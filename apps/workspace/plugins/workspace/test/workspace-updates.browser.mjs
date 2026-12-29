import assert from "node:assert/strict";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";
import { blockStorageListing } from "../../extension-manager/test/device-files.browser.mjs";

import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";

const action = (label) =>
	`export default ({React})=>({AbovePrompt(){return React.createElement("button",{type:"button"},"${label}")}})`;

export async function checkWorkspaceUpdates({ page, server }) {
	const url = `${server.url}/settings/extensions`;
	await visitPage(page, url);
	const { upload, additional, enable, accept, cancel } = workspaceModules(page);
	await upload("notes", action("First"));
	await additional.check();
	await accept.click();
	await enable("notes").waitFor();
	const other = await page.context().newPage();
	try {
		await visitPage(other, url);
		const second = workspaceModules(other);
		await upload("notes", action("Second"));
		await second.upload("notes", action("Third"));
		await second.accept.click();
		await second.enable("notes").waitFor();
		await accept.click();
		const warning = page.getByRole("alert").filter({ hasText: "This module changed in another tab" });
		await warning.waitFor();
		await cancel.click();
		// Exercise a write racing with storage notification before the UI can refresh.
		await page.evaluate(() => localStorage.removeItem("tome.workspace.parts.notes"));
		await enable("notes").click();
		await warning.waitFor();
		assert.equal(await page.evaluate(() => localStorage.getItem("tome.workspace.parts.notes")), null);
		await second.enable("notes").waitFor({ state: "hidden" });
		await second.upload("notes", action("New version"));
		await second.additional.check();
		await second.accept.click();
		await enable("notes").waitFor();
		await visitPage(page, `${server.url}/`);
		await page.getByRole("button", { name: "New version", exact: true }).waitFor();
		await blockStorageListing(page);
		await page.getByRole("button", { name: "New version", exact: true }).waitFor({ state: "hidden" });
		await collectPage(other);
	} finally {
		await other.close();
	}
}

export async function checkWorkspaceRecovery({ page, server }) {
	const url = `${server.url}/settings/extensions`;
	await visitPage(page, url);
	await page.evaluate(() => {
		localStorage.setItem("tome.workspace.parts.corrupt", "{");
		localStorage.setItem(
			"tome.workspace.parts.unsafe",
			JSON.stringify({ source: 'localStorage.setItem("bad-module","yes")', enabled: "false", projectId: null }),
		);
	});
	await visitPage(page, url);
	const { upload, additional, accept, enable } = workspaceModules(page);
	await upload("corrupt", action("Repaired"));
	await accept.waitFor();
	assert.equal(await additional.isEnabled(), true, "A broken record must not lock its filename");
	await additional.check();
	await accept.click();
	await enable("corrupt").waitFor();
	const files = {
		later: `await new Promise(resolve=>{window.finishLoad=resolve});export default ()=>{localStorage.setItem("retired","yes");return {AbovePrompt(){return null}}}`,
		invalid: "export default ()=>({parts:Array(1)})",
		messages: "export default ()=>({messages:[{}]})",
		layout: "export default ()=>({Navigation(){return null}})",
		ready: action("Still here"),
	};
	for (const [name, source] of Object.entries(files)) {
		await upload(name, source);
		await additional.check();
		await accept.click();
		await enable(name).waitFor();
	}
	await visitPage(page, `${server.url}/`);
	await page.getByRole("button", { name: "Repaired" }).waitFor();
	const alert = page.getByRole("alert").filter({ hasText: "invalid.mjs" });
	await alert.filter({ hasText: "layout.mjs" }).waitFor();
	await alert.filter({ hasText: "messages.mjs" }).waitFor();
	await page.waitForFunction(() => window.finishLoad !== undefined);
	await page.getByRole("button", { name: "Still here" }).waitFor();
	await alert.getByRole("button", { name: "Dismiss" }).click();
	await alert.waitFor({ state: "hidden" });
	const other = await page.context().newPage();
	try {
		await visitPage(other, url);
		const second = workspaceModules(other);
		await second.enable("later").uncheck();
		await second.enable("ready").uncheck();
		await page.getByRole("button", { name: "Still here" }).waitFor({ state: "hidden" });
		await page.evaluate(async () => {
			window.finishLoad();
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		});
		assert.deepEqual(await page.evaluate(() => ["bad-module", "retired"].map((name) => localStorage.getItem(name))), [
			null,
			null,
		]);
		await second.enable("ready").check();
		await page.getByRole("button", { name: "Still here" }).waitFor();
		await collectPage(other);
	} finally {
		await other.close();
	}
}

export async function checkWorkspaceFallback({ page, server }) {
	const manage = `${server.url}/settings/extensions`;
	await visitPage(page, manage);
	const { upload, accept } = workspaceModules(page);
	await upload("loading", "await new Promise(()=>{});export default ()=>({Home(){return null}})");
	await accept.click();
	await page.getByRole("combobox", { name: "Chat workspace", exact: true }).waitFor();
	await visitPage(page, `${server.url}/`);
	await page.getByRole("link", { name: "Manage plugins" }).click();
	await page.getByRole("button", { name: "Remove workspace" }).click();
	await page.getByRole("combobox", { name: "Chat workspace", exact: true }).waitFor({ state: "hidden" });
	await page
		.getByRole("button", { name: "Close settings", exact: true })
		.or(page.getByRole("button", { name: "Done", exact: true }))
		.click();
	await page.getByLabel("Message", { exact: true }).waitFor();
}
