import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";
import assert from "node:assert/strict";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

function controls(label, order = 0) {
	return `
  localStorage.setItem("loaded-${label}", "true");
  export default function({ React, useWorkspaceInfo }) {
    const el = React.createElement;
    return {
      parts: [
        { slot: "AbovePrompt", order: ${order}, render({ draft, replaceDraft, disabled }) {
          const { projectId } = useWorkspaceInfo();
          return el("button", { type:"button", disabled, "data-extra":projectId || "home",
            onClick:()=>replaceDraft(draft + " ${label}") }, "${label}");
        }},
        { slot: "ChatHeader", render({ channelId }) {return el("span", {"data-chat":channelId}, "${label}");} },
        { slot: "Home", render() {return el("span", { "data-home":"" }, "${label}");} },
        { slot: "Sidebar", render() {return el("span", { "data-nav":"" }, "${label}");} },
        { slot: "SettingsSection", render({tab}) {return el("span", { "data-settings":tab }, "${label}");} },
        { slot: "ModelPicker", render() {return el("span", {"data-model":""}, "${label}");} },
      ],
      commands:[{slug:"append",title:"Append label",run({args}){localStorage.setItem("winner","${label} "+args)}}],
    };
  }`;
}
export async function checkWorkspaceParts({ page, server }) {
	const project = await server.db.createProject({ name: "Studio", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: project.id, opening: "Check my draft" });
	const visit = (path) => visitPage(page, server.url + path);
	const manage = () => visit("/settings/extensions");
	const thread = () => visit(`/channel/${chat.id}`);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const { install, example } = workspaceModules(page);
	const list = async (selector) => page.locator(selector).allTextContents();
	const visible = async (labels) => {
		await page.waitForFunction((n) => document.querySelectorAll("[data-extra]").length === n, labels.length);
		assert.deepEqual(await list("[data-extra]"), labels);
	};
	const loaded = (name) => page.evaluate((key) => localStorage.getItem(key), `loaded-${name}`);
	await manage();
	await example("studio.mjs", { projectId: project.id });
	await install("zulu", controls("Z"));
	await install("alfa", controls("A"));
	await install("middle", controls("M", -5), project.id);
	assert.equal(await loaded("A"), null, "Settings must never run the trusted code being managed");
	await visit("/");
	await visible(["A", "Z"]);
	assert.equal(await loaded("M"), null, "Project-only code must not run on personal Home");
	assert.deepEqual(await list("[data-home]"), ["A", "Z"]);
	assert.deepEqual(await list("[data-nav]"), ["A", "Z"]);
	assert.deepEqual(await list("[data-model]"), ["A", "Z"]);
	await thread();
	const draft = page.getByPlaceholder("Write a draft…");
	await draft.waitFor();
	await visible(["M", "A", "Z"]);
	assert.deepEqual(await list(`[data-chat='${chat.id}']`), ["A", "M", "Z"]);
	await draft.fill("Draft");
	await button("Z").click();
	await button("A").click();
	assert.equal(await draft.inputValue(), "Draft Z A");
	// Revoking access from another tab must detach that module without resetting the draft or its neighbours.
	const other = await page.context().newPage();
	try {
		await visitPage(other, `${server.url}/settings/extensions`);
		const enabled = other.getByRole("checkbox", { name: "Enable alfa.mjs" });
		await enabled.uncheck();
		await visible(["M", "Z"]);
		assert.equal(await draft.inputValue(), "Draft Z A");
		await enabled.check();
		await visible(["M", "A", "Z"]);
		assert.equal(await draft.inputValue(), "Draft Z A");
		await collectPage(other);
	} finally {
		await other.close();
	}
	await draft.fill("/append content");
	await draft.press("Enter");
	await page.waitForFunction(() => localStorage.getItem("winner"));
	assert.equal(await page.evaluate(() => localStorage.getItem("winner")), "A content");
	await visit("/settings/preferences");
	await page.locator('[data-settings="preferences"]').first().waitFor();
	assert.deepEqual(await list('[data-settings="preferences"]'), ["A", "Z"]);
	await manage();
	const active = (name) => page.getByRole("checkbox", { name: `Enable ${name}.mjs` });
	await active("alfa").uncheck();
	await page.evaluate(() => localStorage.removeItem("loaded-A"));
	await thread();
	await visible(["M", "Z"]);
	assert.equal(await loaded("A"), null);
	await manage();
	await install("alfa", controls("Updated"));
	assert.equal(await active("alfa").isChecked(), false);
	await active("alfa").check();
	await button("Remove zulu.mjs").click();
	await page.setViewportSize({ width: 390, height: 810 });
	await thread();
	await visible(["M", "Updated"]);
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	await manage();
	await install(
		"throwing",
		`export default ({ React }) => ({parts:[
 {slot:"AbovePrompt",render(){throw Error("no")}},
 {slot:"AbovePrompt",render(){return React.createElement("button",{type:"button"},"Other control")}}
 ]})`,
	);
	await install("bad", 'export default ()=>({parts:[{slot:"NoSuchSlot",render(){return null}}]})');
	await install("late", "await new Promise(()=>{});export default ()=>({})");
	await thread();
	await visible(["M", "Updated"]);
	await page.getByRole("alert").filter({ hasText: "bad.mjs" }).waitFor();
	await page.getByRole("alert").filter({ hasText: "throwing.mjs" }).waitFor();
	await button("Other control").waitFor();
	await draft.fill("After");
	await button("Updated").click();
	assert.equal(await draft.inputValue(), "After Updated");
	await manage();
	assert.equal(await page.locator("[data-extra],[data-settings],[data-nav]").count(), 0);
	for (const name of ["bad", "late", "throwing", "middle", "alfa"]) await button(`Remove ${name}.mjs`).click();
	await thread();
	await draft.waitFor();
	await visible([]);
}
