import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { selectPanel, visitPage } from "../../../test/browser/browser-host.mjs";
import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";

export async function checkWorkspaceViews({ page, server }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", opening: "Check my outline" });
	const agent = await server.db.getAgent("agent-tome", chat.id);
	await writeFile(join(agent.workspaceDir, "plan.txt"), "Chapter one");
	const visit = (path) => visitPage(page, server.url + path);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const { install, enable, example } = workspaceModules(page);
	await visit("/settings/extensions");
	await install(
		"insert",
		`export default ({React:{createElement:h}})=>({parts:[
 {slot:"PromptActions",render({insertText,disabled}) {
  return h("button",{type:"button",disabled,onClick:()=>{
   insertText("the notes");
   insertText("late change");
  }},"Insert notes");
 }},
 {slot:"PromptFooter",render({draft,attachFiles,uploading}) {
  return h("button",{type:"button",disabled:!attachFiles||uploading,onClick:()=>{
   attachFiles([new File([draft],"draft.txt",{type:"text/plain"})]);
   attachFiles([new File([draft],"duplicate.txt",{type:"text/plain"})]);
  }},"Attach draft");
 }},
]})`,
	);
	await install(
		"outline",
		`export default ({React:{createElement:h}})=>({parts:[
 {slot:"FilePreview", replace:true,render({content,path,truncated}) {
 return h("h2",null,path+" · "+content+(truncated?"…":""));
 }},
 {slot:"ModelPicker",order:-1,replace:true,render({children}) {
 return h("div",{"data-custom":"model",style:{display:"contents"}},children);
 }},
 {slot:"PhoneNavigation",replace:true,render({items,close}) {
 return h("button",{onClick:close},"Back to chat ("+items.length+")");
 }},
 {slot:"ChatHeader",render(){return h("button",{type:"button",style:{minWidth:"420px"}},"Wide tool")}},
 {slot:"TitleBar",render({channelId}){return h("small",{"data-title":channelId},"Outline");}},
]})`,
	);
	await install(
		"inspect",
		`export default ({React:{createElement:h}})=>({parts:[
 {slot:"FilePreview",order:-1,replace:true,render(){throw Error("bad preview")}},
 {slot:"ModelPicker",replace:true, render(){return "Other model"}},
 {slot:"PromptActions",render({draft,replaceDraft}){return h("button",{type:"button",onClick:()=>replaceDraft(draft+" · Outline")},"Append outline")}},
]})`,
	);
	await visit(`/channel/${chat.id}`);
	const field = page.getByLabel("Message", { exact: true });
	await field.fill("Read this");
	await button("Append outline").click();
	assert.equal(await field.inputValue(), "Read this · Outline");
	await field.evaluate((input) => input.setSelectionRange(5, 9));
	await button("Insert notes").click();
	assert.equal(await field.inputValue(), "Read the notes · Outline");
	assert.equal(
		await field.evaluate(
			(input) => document.activeElement === input && input.selectionStart === 14 && input.selectionEnd === 14,
		),
		true,
	);
	await page.keyboard.type("!");
	assert.equal(await field.inputValue(), "Read the notes! · Outline");
	await button("Attach draft").click();
	await page.getByText("Wait for the current upload to finish.", { exact: true }).waitFor({ timeout: 3000 });
	await button("Remove draft.txt").click();
	assert.equal(await button("Remove duplicate.txt").count(), 0);
	assert.equal(await field.inputValue(), "Read the notes! · Outline");
	await page.locator('[data-custom="model"] button').first().waitFor();
	assert.equal(await page.getByText("Other model", { exact: true }).count(), 0);
	await page.locator(`[data-title="${chat.id}"]`).waitFor();
	await button("Computer").click();
	await selectPanel(page, "Files");
	await page.getByRole("button", { name: /plan\.txt/ }).click();
	await page.getByRole("heading", { name: "plan.txt · Chapter one" }).waitFor();
	await page.getByRole("alert").filter({ hasText: "inspect.mjs" }).getByRole("button", { name: "Dismiss" }).click();
	await button("Edit file").click();
	assert.equal(await page.getByLabel("File text", { exact: true }).inputValue(), "Chapter one");
	await button("Cancel").click();
	await page.setViewportSize({ width: 320, height: 720 });
	await visit(`/channel/${chat.id}`);
	await button("Wide tool").waitFor();
	assert.ok(
		await page.locator(".chat-header").evaluate((header) => header.scrollWidth <= header.clientWidth + 1),
		"A wide extension must leave the built-in actions reachable",
	);
	await visit("/");
	await button("Append outline").waitFor();
	await button("Attach draft").waitFor();
	await field.fill("⭐  work");
	await field.evaluate((input) => input.setSelectionRange(2, 2));
	await button("Insert notes").click();
	assert.equal(await field.inputValue(), "⭐ the notes work");
	await field.fill("");
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
	await button("Open navigation").click();
	await page.getByRole("button", { name: /Back to chat \([1-9]/ }).click();
	await button("Open navigation").waitFor();
	await visit("/settings/extensions");
	await enable("outline").uncheck();
	await example("reading-tools.mjs", { controls: true });
	await visit("/");
	await page.getByText("Other model", { exact: true }).waitFor();
	await button("Cite sources").click();
	assert.match(await field.inputValue(), /^Cite your sources/);
	assert.ok(await button("Sources requested").isDisabled());
	await button("Open navigation").click();
	await page.getByRole("navigation", { name: "Mobile navigation", exact: true }).waitFor();
	await page.setViewportSize({ width: 1200, height: 800 });
	await visit("/settings/extensions");
	await enable("inspect").uncheck();
	await visit(`/channel/${chat.id}`);
	await button("Computer").click();
	await selectPanel(page, "Files");
	await page.getByRole("button", { name: /plan\.txt/ }).click();
	const file = page.getByRole("region", { name: "File contents" });
	await file.getByText("2 words").waitFor();
	await file.getByText("Chapter one", { exact: true }).waitFor();
}
