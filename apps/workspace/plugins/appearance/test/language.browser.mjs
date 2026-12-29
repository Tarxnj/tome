import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import assert from "node:assert/strict";
import { clickToReload, collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkLanguage({ page, server, faux }) {
	const second = await page.context().newPage();
	try {
		await page.addInitScript(() =>
			Object.defineProperty(navigator, "languages", { value: ["it-IT"], configurable: true }),
		);
		await page.route(/\/assets\/fr-[^/]+\.js$/, (route) => route.abort(), { times: 1 });
		await visitPage(page, `${server.url}/settings/appearance`);
		const locale = page.getByRole("combobox", { name: "Interface language" });
		await locale.waitFor({ timeout: 3200 });
		assert.equal(await locale.inputValue(), "system");
		await locale.selectOption("fr");
		await page.getByRole("alert").filter({ hasText: "Couldn’t load Français" }).waitFor({ timeout: 3500 });
		assert.equal(await page.locator("html").getAttribute("lang"), "en");
		await locale.selectOption("en");
		await page.getByRole("alert").filter({ hasText: "Couldn’t load Français" }).waitFor({ state: "hidden" });
		await page.route(
			/\/assets\/de-[^/]+\.js$/,
			(route) =>
				route.fulfill({
					contentType: "application/javascript",
					body: 'export default {};export const books={pending:{task:"Aufgabe {wrong}"}}',
				}),
			{ times: 1 },
		);
		await locale.selectOption("de");
		await page.getByRole("alert").filter({ hasText: "Couldn’t load Deutsch" }).waitFor({ timeout: 3500 });
		await page.route(
			/\/assets\/fr-[^/]+\.js$/,
			(route) =>
				route.fulfill({
					contentType: "application/javascript",
					body: 'export default {"Review {name}":"Vérifier {wrong}"}',
				}),
			{ times: 1 },
		);
		await locale.selectOption("fr");
		await page.getByRole("alert").filter({ hasText: "Couldn’t load Français" }).waitFor({ timeout: 3500 });
		assert.equal(await page.locator("html").getAttribute("lang"), "en");
		await clickToReload(page, page.getByRole("button", { name: "Reload tome" }));
		await page.getByRole("heading", { name: "Apparence", exact: true }).waitFor({ timeout: 3500 });
		await page.getByRole("combobox", { name: "Langue de l’interface" }).selectOption("en");
		await locale.waitFor();
		await visitPage(second, `${server.url}/activity`);
		const filters = second.getByRole("textbox", { name: "Filter activity" });
		await filters.fill("No results here");
		await locale.selectOption("fr");
		await page.getByRole("heading", { name: "Apparence", exact: true }).waitFor({ timeout: 3200 });
		await second.getByRole("heading", { name: "Activité", exact: true }).waitFor();
		assert.equal(await second.getByRole("textbox", { name: "Filtrer l’activité" }).inputValue(), "No results here");
		await visitPage(second);
		await second.getByRole("heading", { name: "Activité", exact: true }).waitFor();
		await second.keyboard.press("Control+k");
		const palette = second.getByRole("dialog", { name: "Palette de commandes" });
		await palette.getByRole("combobox").fill("reprendre une discussion");
		await palette.getByRole("option", { name: /Accueil.*Lancer une tâche ou reprendre une discussion/ }).waitFor({
			timeout: 3200,
		});
		await second.keyboard.press("Escape");
		await second.setViewportSize({ width: 320, height: 640 });
		await visitPage(second, `${server.url}/agent/agent-tome`);
		const save = second.getByRole("button", { name: "Enregistrer les modifications", exact: true });
		await save.waitFor({ timeout: 3200 });
		assert.ok(
			await save.evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
			"The save action must fit the phone screen",
		);
		const ocean = second.getByRole("button", { name: "Océan", exact: true });
		await ocean.press("Space", { timeout: 3300 });
		assert.equal(await ocean.getAttribute("aria-pressed"), "true");
		await second.route("**/api/workspace-folders?*", (route) =>
			route.fulfill({ json: { directory: "/home", folders: [] } }),
		);
		const choose = second.getByRole("button", { name: "Choisir un dossier", exact: true });
		await choose.press("Enter");
		const folders = second.getByRole("region", { name: "Dossiers de l’hôte" });
		await folders.getByRole("button", { name: "Dossier personnel" }).waitFor({ timeout: 3200 });
		await folders.getByRole("button", { name: "Espaces de travail" }).waitFor({ timeout: 3200 });
		assert.ok(await folders.evaluate((el) => el.scrollWidth <= el.clientWidth));
		await folders.getByRole("button", { name: "Annuler" }).press("Enter");
		assert.ok(await choose.evaluate((el) => el === document.activeElement));
		await second.setViewportSize({ width: 1152, height: 820 });
		await visitPage(second, `${server.url}/settings/providers`);
		await second.getByRole("button", { name: /Se connecter avec ChatGPT/ }).waitFor({ timeout: 3200 });
		const provider = second.getByRole("searchbox", { name: "Rechercher un fournisseur" });
		await provider.fill("clé API");
		await second.getByText("tome chiffre les clés sur l’hôte.").waitFor({ timeout: 3200 });
		assert.equal(await second.getByRole("button", { name: /Se connecter avec ChatGPT/ }).count(), 0);
		await second
			.getByRole("button", { name: /OpenAI.*clé d’API/ })
			.first()
			.click({ timeout: 3200 });
		await second.getByRole("dialog").getByText("Utilisez une clé d’API OpenAI.").waitFor({ timeout: 3200 });
		await visitPage(second, `${server.url}/activity`);
		await visitPage(page);
		const french = page.getByRole("combobox", { name: "Langue de l’interface" });
		await french.waitFor();
		assert.equal(await french.inputValue(), "fr");
		assert.equal(await page.locator("html").getAttribute("lang"), "fr");
		await page.getByRole("searchbox", { name: "Rechercher un réglage" }).fill("langue");
		await page.getByRole("button", { name: "Apparence", exact: true }).waitFor();
		await french.selectOption("en");
		await locale.waitFor();
		await second.getByRole("heading", { name: "Activity", exact: true }).waitFor();
		const agent = await server.db.getAgent("agent-tome");
		const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "ask_always" });
		const file = { path: "Proof.md", content: "Copy and Delete are user text. {agent} $&" };
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", file, { id: "unchanged" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("File saved."),
		]);
		await visitPage(second, `${server.url}/channel/${chat.id}`);
		await server.runtime.sendMessage(chat.id, { content: "Save the unchanged text." });
		const card = second.locator('[data-slot="approval-card"]');
		await card.getByRole("button", { name: "Allow once" }).waitFor();
		const pending = () => server.db.approvals.list({ channelId: chat.id, status: "pending" });
		const [request] = await pending();
		assert.equal(request.toolName, "write");
		await locale.selectOption("fr");
		await card.getByRole("heading", { name: /souhaite enregistrer Proof\.md/ }).waitFor({ timeout: 3500 });
		assert.deepEqual(
			(await pending()).map((r) => r.id),
			[request.id],
		);
		await card.getByRole("button", { name: "Autoriser une fois" }).click();
		await second.locator("[data-reply-prose]").getByText("File saved.", { exact: true }).waitFor();
		assert.equal(await readFile(join(agent.workspaceDir, file.path), "utf8"), file.content);
		assert.deepEqual(await pending(), []);
		await french.selectOption("system");
		await locale.waitFor();
		assert.equal(await page.locator("html").getAttribute("lang"), "en");
		await page.evaluate(() => {
			Object.defineProperty(navigator, "languages", { value: ["it", "fr-CA"], configurable: true });
			window.dispatchEvent(new Event("languagechange"));
		});
		await french.waitFor({ timeout: 2500 });
		assert.equal(await french.inputValue(), "system");
		await page.evaluate(() => {
			// Restore a frozen tab whose choice changed while the document was suspended.
			localStorage.setItem("tome.language", "en");
			window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
		});
		await locale.waitFor({ timeout: 2500 });
		assert.equal(await locale.inputValue(), "en");
		await collectPage(second);
	} finally {
		await second.close();
	}
}
