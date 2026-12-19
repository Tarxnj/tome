import { checkGuestLinks } from "../../plugins/sharing/test/guest-links.browser.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { chromium } from "playwright-core";
import { checkAgentSettings } from "../../plugins/agents/test/agent-settings.browser.mjs";
import { checkCommands } from "../../plugins/chat/test/commands.browser.mjs";
import { checkAccounts, checkEndpointDiscovery } from "../../plugins/providers/test/accounts.browser.mjs";
import { checkAppConnections } from "../../plugins/connections/test/app-connections.browser.mjs";
import { chromiumPath, collectPage, visitPage, createTomeServer, webDistDir } from "./browser-host.mjs";

const dataDir = await mkdtemp(join(tmpdir(), "tome-settings-"));
let server;
let browser;
try {
	server = await createTomeServer({ port: 0, dataDir, useLock: false, webDistDir });
	const faux = fauxProvider({
		provider: "browser-fixture",
		models: [{ id: "reasoning", name: "Studio Reasoning", reasoning: true }],
	});
	server.auth.models.setProvider(faux.provider);
	await server.db.updateSettings({
		defaultProvider: "browser-fixture",
		defaultModel: "reasoning",
		onboardingCompleted: true,
	});
	faux.setResponses([fauxAssistantMessage("Studio responded remotely.")]);
	browser = await chromium.launch({ executablePath: chromiumPath });
	const page = await browser.newPage({ viewport: { width: 1360, height: 870 } });
	page.setDefaultTimeout(15000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await visitPage(page, `${server.url}/agent`);
	await checkAgentSettings(page, server);
	await checkAppConnections(page, server);
	await checkAccounts(page, server);
	await checkEndpointDiscovery(page, server);
	await checkCommands({ page, server, faux });
	await checkGuestLinks(page, server, dataDir);
	await checkProfileSave(page, server);
	await checkActivityRetry(page, server);
	assert.deepEqual(errors, []);
	await collectPage(page);
	console.log(
		"Browser passed agent settings, app discovery, connection permissions, sign-in, custom endpoints, commands and retry controls.",
	);
} finally {
	try {
		await browser?.close();
	} finally {
		try {
			await server?.close();
		} finally {
			await rm(dataDir, { recursive: true, force: true });
		}
	}
}

async function checkProfileSave(page, server) {
	await visitPage(page, `${server.url}/settings/general`);
	const name = page.getByLabel("Your name", { exact: true });
	await name.fill("First edit");
	const gate = Promise.withResolvers();
	const patch = page.waitForRequest("**/api/settings");
	await page.route(
		"**/api/settings",
		async (route) => {
			await gate.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	const save = page.getByRole("button", { name: "Save changes", exact: true });
	await save.click();
	try {
		assert.deepEqual((await patch).postDataJSON(), { userName: "First edit" });
		await name.fill("Second edit");
	} finally {
		gate.resolve();
	}
	await save.waitFor();
	assert.equal(await name.inputValue(), "Second edit");
	await name.press("Enter");
	await page.getByRole("button", { name: "Saved", exact: true }).waitFor();
	await visitPage(page);
	assert.equal(await name.inputValue(), "Second edit");
}

async function checkActivityRetry(page, server) {
	await page.route("**/api/audit", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
	await visitPage(page, `${server.url}/activity`);
	await page.getByRole("alert").filter({ hasText: "Couldn’t load activity" }).waitFor();
	assert.equal(await page.getByText("No activity recorded").count(), 0);
	await page.unroute("**/api/audit");
	await page.route("**/api/audit", (route) => route.fulfill({ json: [] }), { times: 1 });
	await page.getByRole("button", { name: "Retry", exact: true }).click();
	await page.getByText("No activity recorded").waitFor();
}
