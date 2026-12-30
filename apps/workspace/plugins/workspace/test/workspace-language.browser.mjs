import assert from "node:assert/strict";
import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

const source = `export default ({ React, defineMessages, useMessage, useMessages }) => {
 const local = {language:"en",messages:{badge:"Private"},translations:{fr:{badge:"Privé"}}};
 const overview = defineMessages("workspace.today", {
   language: "en", messages: { heading: "Review {file}" },
 });
 const item = JSON.parse(JSON.stringify(overview.reference("heading", { file: "Inbox.md" })));
 return {
   messages: [overview],
   AbovePrompt() { return React.createElement("p", { "data-heading": useMessages(local).text("badge") }, useMessage(item)); },
 };
};`;

const translation = `export default () => ({
 translations: [{namespace:"workspace.today", language:"fr", messages:{heading:"Vérifier {file}"}}]
});`;

export async function checkPluginLanguages({ page, server }) {
	const visit = (url) => visitPage(page, server.url + url);
	const { install } = workspaceModules(page);
	await visit("/settings/extensions");
	// The contribution sorts before the plugin that owns the message.
	await install("french", translation);
	await install("review", source);
	await install(
		"zzrepeat",
		'export default ({defineMessages})=>({messages:[defineMessages("workspace.today",{language:"en",messages:{other:"Another"}})]})',
	);
	await install("wrong", translation.replace("{file}", "{wrong}"));
	await visit("/");
	const message = page.locator("[data-heading]");
	await message.waitFor({ timeout: 4000 });
	assert.equal(await message.textContent(), "Review Inbox.md");
	assert.equal(await message.getAttribute("data-heading"), "Private");
	const duplicate = page.getByRole("alert").filter({ hasText: "zzrepeat.mjs" });
	await duplicate.waitFor();
	const warn = page.getByRole("alert").filter({ hasText: "wrong.mjs" });
	await warn.waitFor();
	const another = await page.context().newPage();
	try {
		await visitPage(another, `${server.url}/settings/appearance`);
		const choose = another.getByRole("combobox", { name: "Interface language" });
		await choose.selectOption("fr");
		await page.getByText("Vérifier Inbox.md", { exact: true }).waitFor({ timeout: 4200 });
		assert.equal(await message.getAttribute("data-heading"), "Privé");
		await another.getByRole("combobox", { name: "Langue de l’interface" }).selectOption("en");
		await page.getByText("Review Inbox.md", { exact: true }).waitFor();
		await visitPage(another, `${server.url}/settings/extensions`);
		await workspaceModules(another).enable("wrong").uncheck();
		await warn.waitFor({ state: "hidden" });
		await duplicate.waitFor();
		await workspaceModules(another).enable("zzrepeat").uncheck();
		await duplicate.waitFor({ state: "hidden" });
		await workspaceModules(another).enable("french").uncheck();
		await visitPage(another, `${server.url}/settings/appearance`);
		await choose.selectOption("fr");
		await page.locator("html[lang=fr]").waitFor();
		assert.equal(await message.textContent(), "Review Inbox.md");
		assert.equal(await message.getAttribute("data-heading"), "Privé");
		server.reloadUiExtensions([{ id: "brief", name: "Brief", views: ["panel"], html: "<p>Brief</p>" }]);
		await visitPage(another, `${server.url}/settings/layout`);
		await another.getByRole("button", { name: "Épingler Brief" }).waitFor();
		assert.equal(await another.getByRole("button", { name: "Épingler Panneaux", exact: true }).count(), 1);
		await collectPage(another);
	} finally {
		await another.close();
	}
}
