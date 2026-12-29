import assert from "node:assert/strict";
import { envApiKeyAuth, fauxProvider } from "@tome/ai";
import { visitPage, expectActionFailure } from "../../../test/browser/browser-host.mjs";
import { checkSignInQuestions } from "./sign-in-questions.browser.mjs";

async function checkPendingSave(page, path, submit, ...fields) {
	const dialog = page.getByRole("dialog");
	const release = Promise.withResolvers();
	await page.route(
		path,
		async (route) => {
			await release.promise;
			await route.fallback();
		},
		{ times: 1 },
	);
	try {
		await Promise.all([page.waitForRequest(path), submit.click()]);
		for (const field of fields) assert.ok(await field.isDisabled(), "Keep submitted values fixed during a save");
		assert.ok(
			await dialog.getByRole("button", { name: "Cancel" }).isDisabled(),
			"A pending save cannot be cancelled",
		);
		await page.keyboard.press("Escape");
		await dialog.getByRole("button", { name: "Close", exact: true }).click();
		await page.mouse.click(4, 4);
		assert.ok(await dialog.isVisible(), "Stay in the dialog until the save finishes");
	} finally {
		release.resolve();
	}
}

export async function checkAccounts(page, server) {
	await page.setViewportSize({ width: 1200, height: 820 });
	const provider = "anthropic";
	const model = fauxProvider({ provider, models: [{ id: "fixture", name: "Local access test" }] });
	const codes = [];
	let firstSignIn = true;
	server.auth.models.setProvider({
		...model.provider,
		getModels: () => [{ ...model.getModel(), api: "anthropic-messages", promptCache: { short: 300, long: 3600 } }],
		auth: {
			apiKey: {
				name: "Local test key",
				resolve: async ({ credential }) => (credential ? { auth: { apiKey: credential.key } } : undefined),
			},
			oauth: {
				name: "Local fixture",
				async login(interaction) {
					if (firstSignIn) {
						firstSignIn = false;
						const method = await interaction.prompt({
							type: "select",
							message: "Test method",
							options: [{ id: "device", label: "Test device sign-in" }],
						});
						assert.equal(method, "device");
						interaction.notify({
							type: "device_code",
							verificationUri: `${server.url}/fixture`,
							userCode: "TEST-123",
						});
					}
					interaction.notify({ type: "auth_url", url: `${server.url}/fixture` });
					const code = await interaction.prompt({
						type: "manual_code",
						message: "Test sign-in",
						placeholder: "Local verification code",
					});
					codes.push(code);
					if (code !== "demo") throw new Error("Invalid fixture code");
					return {
						type: "oauth",
						access: "private-token",
						refresh: "private-refresh",
						expires: Date.now() + 3600000,
					};
				},
				refresh: async (credential) => credential,
				toAuth: async (credential) => ({ apiKey: credential.access }),
			},
		},
	});
	await visitPage(page, `${server.url}/settings/providers`);
	const dialog = page.getByRole("dialog");
	const open = page.getByText("Sign in with Claude", { exact: true });
	const code = dialog.getByPlaceholder("Local verification code");
	const button = (name) => dialog.getByRole("button", { name, exact: true });
	const start = "**/api/ai/oauth/start";
	await page.setViewportSize({ width: 320, height: 640 });
	await expectActionFailure(page, open, start, "Sign-in service offline");
	assert.equal(
		await dialog.getByText("Starting sign-in session…").count(),
		0,
		"An error should replace the busy message",
	);
	await dialog.getByRole("alert").filter({ hasText: "Sign-in service offline" }).waitFor();
	await button("Try again").click();
	const submit = "**/api/ai/oauth/*/submit";
	const selection = Promise.withResolvers();
	await page.route(submit, (route) => selection.resolve(route), { times: 1 });
	const method = button("Test device sign-in");
	await method.click();
	const methodRoute = await selection.promise;
	assert.ok(await method.isDisabled());
	const reply = await methodRoute.fetch();
	try {
		await code.fill("next code");
		assert.ok(await button("Verifying…").isDisabled());
	} finally {
		await methodRoute.fulfill({ response: reply });
	}
	await button("Continue").waitFor();
	assert.equal(await code.inputValue(), "next code", "A late method reply must preserve the next answer");
	assert.ok(await button("Continue").isEnabled());
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: async () => {
					throw new Error("Permission denied");
				},
			},
		});
	});
	try {
		await dialog.getByRole("button", { name: /^Copy/ }).click();
		await dialog.getByText("Could not copy").waitFor({ timeout: 2500 });
	} finally {
		await page.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
	}
	const unavailable = dialog.getByText("Could not refresh sign-in. Return to this window to retry.", { exact: true });
	await page.route("**/api/ai/oauth/*", (route) => route.fulfill({ status: 503, json: { error: "offline" } }), {
		times: 1,
	});
	const refocus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
	await refocus();
	await unavailable.waitFor({ timeout: 3000 });
	await refocus();
	await unavailable.waitFor({ state: "hidden", timeout: 3000 });
	assert.equal(await code.inputValue(), "next code", "Refreshing the same prompt keeps its answer");
	const cancelled = page.waitForResponse((r) => r.url().endsWith("/cancel"));
	await button("Cancel").click();
	assert.equal((await cancelled).status(), 200);
	assert.deepEqual(codes, []);
	await open.click();
	assert.equal(await code.inputValue(), "", "A new sign-in starts with a blank answer");
	assert.ok(await button("Continue").isDisabled());
	const retry = Promise.withResolvers();
	await page.route(
		submit,
		async (route) => {
			const result = await route.fetch();
			await retry.promise;
			await route.fulfill({ response: result });
		},
		{ times: 1 },
	);
	let lateReply;
	try {
		await code.fill("wrong");
		await button("Continue").click();
		await button("Try again").click({ timeout: 4000 });
		await code.fill("demo");
		lateReply = page.waitForResponse(submit);
	} finally {
		retry.resolve();
	}
	await lateReply;
	await expectActionFailure(page, button("Continue"), submit, "Code service offline");
	assert.equal(await code.inputValue(), "demo");
	assert.ok(await button("Continue").isEnabled());
	await code.press("Enter");
	await dialog.getByText(/Signed in to Anthropic/).waitFor();
	await button("Done").click();
	assert.deepEqual(codes, ["wrong", "demo"]);
	const catalogue = async () => await (await page.request.get(`${server.url}/api/models/catalogue`)).json();
	const signedIn = await catalogue();
	assert(!JSON.stringify(signedIn).includes("private-token"));
	assert(signedIn.connections.some((c) => c.id === provider && c.login === "oauth" && c.ready));
	const socket = page.waitForEvent("websocket");
	await page.route("**/api/bootstrap", async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		Object.assign(
			json.catalogue.connections.find((c) => c.id === provider),
			{ ready: false, error: "Session expired" },
		);
		await route.fulfill({ response, json });
	});
	await visitPage(page);
	const reconnect = page.getByRole("button", { name: "Reconnect", exact: true });
	await expectActionFailure(page, reconnect, start, "Sign-in service unavailable");
	const external = (await socket).waitForEvent("framereceived", ({ payload }) =>
		String(payload).includes("Local verification code"),
	);
	const other = await (await page.request.post(`${server.url}/api/ai/oauth/start`, { data: { provider } })).json();
	await external;
	await page.evaluate(
		() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
	);
	assert.equal(await code.count(), 0, "A failed sign-in must not adopt another window's session");
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "hidden" });
	const otherUrl = `${server.url}/api/ai/oauth/${other.id}`;
	assert.equal((await (await page.request.get(otherUrl)).json()).status, "waiting_code");
	await page.request.post(`${otherUrl}/cancel`);
	await page.unroute("**/api/bootstrap");
	await visitPage(page);
	const request = Promise.withResolvers();
	await page.route(start, (route) => request.resolve(route), { times: 1 });
	await open.click();
	const held = await request.promise;
	const signIn = await held.fetch();
	const session = await signIn.json();
	const cancellation = page.waitForResponse(`**/api/ai/oauth/${session.id}/cancel`);
	await button("Cancel").click();
	await held.fulfill({ response: signIn });
	assert.equal((await cancellation).status(), 200);
	await dialog.waitFor({ state: "hidden" });
	await page.getByText("Prompt cache", { exact: true }).click();
	const cache = page.getByRole("combobox", { name: "Cache retention" });
	const warm = page.getByRole("checkbox", { name: "Keep the cache warm" });
	assert.equal(await warm.isChecked(), false);
	const cacheSaved = () => page.waitForResponse((resp) => resp.url().endsWith("/api/ai/prompt-cache") && resp.ok());
	await Promise.all([cacheSaved(), warm.click()]);
	await page.locator('input[type="checkbox"]:checked').and(warm).waitFor();
	await Promise.all([cacheSaved(), cache.selectOption("long")]);
	await warm.waitFor({ state: "hidden" });
	await Promise.all([cacheSaved(), cache.selectOption("short")]);
	await warm.waitFor();
	assert.equal(await warm.isChecked(), false);
	const disconnect = page.getByRole("button", { name: /Disconnect Anthropic/ });
	await expectActionFailure(page, disconnect, "**/api/ai/connections/anthropic", "Unable to disconnect");
	await disconnect.click();
	await disconnect.waitFor({ state: "hidden" });
	await server.db.updateSettings({ onboardingCompleted: false });
	await visitPage(page, `${server.url}/onboarding`);
	await page.getByRole("button", { name: /^Anthropic \(Claude\)/ }).click();
	await dialog.getByPlaceholder("sk-ant-...").fill("local-only-key");
	await expectActionFailure(page, button("Save key"), "**/api/ai/api-key", "Key rejected");
	await page.route("**/api/settings", (route) => route.fulfill({ status: 503, json: { error: "Settings offline" } }), {
		times: 1,
	});
	await checkPendingSave(page, "**/api/ai/api-key", button("Save key"), dialog.getByLabel("API key", { exact: true }));
	const failure = page.getByRole("alert").filter({ hasText: /could not save setup/i });
	await failure.and(page.locator(":focus")).waitFor();
	assert.ok(await failure.evaluate((el) => el.getBoundingClientRect().top >= 0));
	await page.keyboard.press("Tab");
	assert.ok(
		await page.getByRole("button", { name: "Start chatting" }).evaluate((el) => el === document.activeElement),
	);
	await page.keyboard.press("Enter");
	await page.waitForURL(`${server.url}/`);
	assert.equal((await server.db.getSettings()).onboardingCompleted, true);
	await visitPage(page, `${server.url}/onboarding`);
	await page.getByRole("button", { name: "Start chatting", exact: true }).click();
	await page.waitForURL(`${server.url}/`);
	await visitPage(page, `${server.url}/settings/providers`);
	await disconnect.waitFor();
	assert((await catalogue()).connections.some((c) => c.id === provider && c.login === "api-key"));
	await disconnect.click();
	await disconnect.waitFor({ state: "hidden" });
	await page.setViewportSize({ width: 1200, height: 820 });
	for (const plan of ["Console", "Go"]) {
		const name = `OpenCode ${plan}`;
		await page.getByText(name, { exact: true }).click();
		await dialog.getByLabel("API key", { exact: true }).fill("local-only-key");
		await button("Save key").click();
		const remove = page.getByRole("button", { name: `Disconnect ${name}` });
		await remove.click();
		await remove.waitFor({ state: "hidden" });
	}
	await checkSignInQuestions(page, server);
}

export async function checkEndpointDiscovery(page, server) {
	await visitPage(page, `${server.url}/settings/providers`);
	const dialog = page.getByRole("dialog");
	const custom = page.getByRole("button", { name: /^Custom server/ });
	const model = dialog.getByLabel("Default model ID");
	const url = dialog.getByLabel("Base URL");
	const button = (name) => dialog.getByRole("button", { name, exact: true });
	const api = `${server.url}/api/ai/endpoint/discover`;
	const release = Promise.withResolvers();
	const longModel = `local/${"version".repeat(16)}.gguf`;
	await page.route(api, async (route) => {
		await release.promise;
		await route.fulfill({ json: { models: ["suggested-model", longModel] } });
	});
	try {
		await custom.click();
		await Promise.all([page.waitForRequest(api), button("Discover").click()]);
		await model.fill("manual-choice");
		const blocked = await button("Save endpoint").isDisabled();
		release.resolve();
		await button("suggested-model").waitFor();
		assert.ok(blocked, "Saving waits for the active list of models");
		assert.ok(await button("Save endpoint").isEnabled());
		assert.equal(await model.inputValue(), "manual-choice");
		const viewport = page.viewportSize();
		await page.setViewportSize({ width: 320, height: 640 });
		assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), "Model IDs must fit in the dialog");
		await button(longModel).press("Enter");
		assert.equal(await model.inputValue(), longModel);
		assert.equal(await button(longModel).getAttribute("aria-pressed"), "true");
		await page.setViewportSize(viewport);
		await model.fill("");
		await button("Discover").click();
		await page.waitForFunction(
			() => document.querySelector('[id$="-default-model-id"]')?.value === "suggested-model",
		);
		await url.fill("http://127.0.0.1:7654/v1");
		assert.equal(await model.inputValue(), "", "Drop automatic suggestions when switching to another endpoint");
		await page.route(api, (route) => route.fulfill({ json: { models: ["different-model"] } }), { times: 1 });
		await button("Discover").click();
		await button("different-model").waitFor();
		assert.equal(await model.inputValue(), "different-model");
		const key = dialog.getByLabel("API key (optional)");
		await key.fill("other-account");
		assert.equal(await model.inputValue(), "", "Changing accounts also drops the automatic selection");
		await model.fill("manual-choice");
		assert.equal(await button("suggested-model").count(), 0);
		await page.route(api, (route) => route.fulfill({ status: 503, json: { error: "Local endpoint offline" } }), {
			times: 1,
		});
		await button("Discover").click();
		await dialog.getByText(/Local endpoint offline/).waitFor();
		await key.fill("fixture-only");
		await url.fill("http://127.0.0.1:7655/v1");
		assert.equal(await key.inputValue(), "");
		await key.fill("local-endpoint-key");
		await page.route(api, (route) => route.fulfill({ json: { models: [] } }), { times: 1 });
		await button("Discover").click();
		await dialog.getByText(/No models were listed/).waitFor();
		assert.equal(await model.inputValue(), "manual-choice");
		await button("Discover").click();
		await button("suggested-model").click();
		assert.equal(await model.inputValue(), "suggested-model");
		await dialog.getByLabel("Name", { exact: true }).fill("Fixture gateway");
		await button("Save endpoint").click();
		await dialog.waitFor({ state: "hidden" });
		const disconnect = page.getByRole("button", { name: /Disconnect Fixture gateway/ });
		const row = page.getByRole("group", { name: "Fixture gateway" });
		const prefer = row.getByRole("button", { name: "Set default" });
		const original = page.getByRole("group", { name: "browser-fixture" });
		await expectActionFailure(page, prefer, "**/api/ai/default", "Default unavailable");
		await prefer.click();
		await row.getByText("Default", { exact: true }).waitFor();
		await original.getByRole("button", { name: "Set default" }).click();
		await original.getByText("Default", { exact: true }).waitFor();
		await custom.click();
		await dialog.getByLabel("Name", { exact: true }).fill("Fixture-gateway");
		await url.fill("http://127.0.0.1:7656/v1");
		await button("Discover").click();
		await button("suggested-model").click();
		await page.route(
			"**/api/ai/endpoint",
			async (route) => {
				assert.ok((await route.fetch()).ok());
				await route.fulfill({ status: 503, json: { error: "Endpoint receipt lost" } });
			},
			{ times: 1 },
		);
		await checkPendingSave(page, "**/api/ai/endpoint", button("Save endpoint"), url, model, key);
		await dialog.getByText("Endpoint receipt lost").waitFor();
		assert.ok(await url.isEditable());
		assert.ok(await button("Cancel").isEnabled());
		await button("Save endpoint").click();
		await dialog.waitFor({ state: "hidden" });
		const second = page.getByRole("group", { name: "Fixture-gateway" });
		await second.getByText("http://127.0.0.1:7656/v1").waitFor();
		assert.equal(await row.getByText("http://127.0.0.1:7655/v1").count(), 1, "Retain the first server");
		await second.getByRole("button", { name: "Disconnect Fixture-gateway" }).click();
		await second.waitFor({ state: "hidden" });
		await disconnect.click();
		await disconnect.waitFor({ state: "hidden" });
	} finally {
		release.resolve();
		await page.unroute(api);
	}
}

export async function checkAccountModels(page, server) {
	const original = globalThis.fetch;
	const [first] = server.auth.models.getModels("openrouter");

	const answer = Promise.withResolvers();
	let queries = 0;
	globalThis.fetch = async (input, init) => {
		if (new URL(String(input?.url ?? input)).hostname !== "openrouter.ai") return original(input, init);
		assert.equal(String(input), "https://openrouter.ai/api/v1/models/user");
		assert.equal(new Headers(init?.headers).get("authorization"), "Bearer fixture-account");
		queries++;
		if (queries > 1) return new Response(null, { status: 503 });

		await answer.promise;
		return Response.json({ data: [{ id: first.id }] });
	};
	try {
		await server.auth.saveApiKey("openrouter", "fixture-account");
		await page.setViewportSize({ width: 375, height: 780 });
		await visitPage(page, `${server.url}/settings/providers`);
		const row = page.getByRole("group", { name: "OpenRouter", exact: true });
		const button = (name) => row.getByRole("button", { name, exact: true });
		await button("Check models").click();
		await button("Checking…").waitFor();
		assert.equal(await button("Checking…").isDisabled(), true);

		answer.resolve();
		await button("Refresh models").waitFor();
		await row.getByText("1 chat model", { exact: false }).waitFor();
		assert(await row.evaluate((element) => element.scrollWidth <= element.clientWidth));
		await button("Refresh models").click();
		await page.getByText("Could not check OpenRouter model access.", { exact: false }).waitFor();
		await button("Show all").click();
		await button("Check models").waitFor();
		assert.equal(queries, 2);
		await button("Disconnect OpenRouter").click();
		await row.waitFor({ state: "detached" });
	} finally {
		answer.resolve();
		globalThis.fetch = original;
		await page.setViewportSize({ width: 1200, height: 820 });
	}
}

export async function checkPluginAccounts({ page, server }) {
	const id = "plugin.orbit";
	const name = "Orbit AI";
	const model = fauxProvider({ provider: id, api: "orbit-chat", models: [{ id: "pilot", name: "Orbit Pilot" }] });
	const provider = {
		...model.provider,
		name,
		auth: {
			apiKey: {
				...envApiKeyAuth(name, []),
				async login(interaction) {
					const secret = await interaction.prompt({ type: "secret", message: "Pilot key" });
					const region = await interaction.prompt({ type: "text", message: "Service region" });
					return { type: "api_key", key: `normalized-${secret}`, env: { REGION: region } };
				},
				async resolve({ credential }) {
					return credential?.key === "normalized-plugin-test-key" && credential.env?.REGION === "west"
						? { auth: { apiKey: credential.key } }
						: undefined;
				},
			},
		},
	};
	const install = () => server.runtime.reloadExtensions([{ name: "orbit", providers: [provider] }]);
	const remove = () => server.runtime.reloadExtensions([]);
	await visitPage(page, `${server.url}/settings/providers`);
	const button = page.getByRole("button", { name: /^Orbit AI Provided by/ });
	const dialog = page.getByRole("dialog");
	const key = dialog.getByLabel("Pilot key", { exact: true });
	await page.getByRole("searchbox", { name: "Find a provider" }).waitFor();
	assert.equal(await button.count(), 0);
	install();
	await button.click();
	await key.fill("never-saved");
	remove();
	await dialog.waitFor({ state: "hidden", timeout: 4000 });
	await button.waitFor({ state: "hidden" });
	install();
	await button.click();
	assert.equal(await key.inputValue(), "");
	assert.equal(await key.getAttribute("type"), "password");
	await key.fill("plugin-test-key");
	const next = dialog.getByRole("button", { name: "Continue", exact: true });
	await next.click();
	const region = dialog.getByLabel("Service region", { exact: true });
	assert.equal(await region.inputValue(), "");
	await region.fill("west");
	await next.click();
	await dialog.getByRole("button", { name: "Done", exact: true }).click();
	await dialog.waitFor({ state: "hidden" });
	const connection = page.getByRole("group", { name, exact: true });
	await connection.getByText("pilot", { exact: true }).waitFor();
	await connection.getByRole("button", { name: "Set default" }).click();
	await connection.getByText("Default", { exact: true }).waitFor();
	await page.setViewportSize({ width: 390, height: 840 });
	remove();
	const warning = page.getByText(/^Plugin unavailable/);
	await warning.waitFor();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
	await page.getByRole("button", { name: `Disconnect ${id}` }).click();
	await warning.waitFor({ state: "hidden" });
	install();
	await button.waitFor();
	assert.equal(await server.auth.resolveModelRef({ provider: id }), null);

	// A tools-only sign-in saves its credentials but must leave the chat setup open.
	const finish = Promise.withResolvers();
	const specialist = {
		...provider,
		auth: {
			apiKey: {
				...provider.auth.apiKey,
				async check({ credential }) {
					if (!credential) return;
					await finish.promise;
					return { type: "api_key" };
				},
			},
		},
		getModels: () => [],
		getAllModels: () => [{ ...model.getModel(), type: "image", output: ["image"] }],
		async generateImages() {
			throw new Error("No generation was requested");
		},
	};
	server.auth.models.deleteProvider("browser-fixture");
	server.runtime.reloadExtensions([{ name: "orbit", providers: [specialist] }]);
	await server.db.updateSettings({ defaultProvider: null, defaultModel: null, onboardingCompleted: false });
	await visitPage(page, `${server.url}/onboarding`);
	await button.click();
	await key.fill("plugin-test-key");
	await next.click();
	await region.fill("west");
	await next.click();
	try {
		const saving = dialog.getByText("Saving…", { exact: true });
		await saving.waitFor({ timeout: 4000 });
		assert.throws(remove, /saving/i);
		assert.equal(await dialog.getByRole("button", { name: "Cancel" }).count(), 0);
		await page.keyboard.press("Escape");
		await saving.waitFor();
	} finally {
		finish.resolve();
	}
	await dialog.getByRole("button", { name: "Done", exact: true }).click();
	await page.getByText("Your specialist tools are connected. Choose a chat model to start.").waitFor();
	assert.equal((await server.db.getSettings()).onboardingCompleted, false);

	const chat = fauxProvider({ provider: "plugin.planet", api: "orbit-chat" });
	server.runtime.reloadExtensions([
		{ name: "orbit", providers: [specialist] },
		{ name: "planet", providers: [{ ...chat.provider, name: "Planet", auth: provider.auth }] },
	]);
	await page.getByRole("button", { name: /^Planet Provided by/ }).click();
	await key.fill("plugin-test-key");
	await next.click();
	await region.fill("west");
	await next.click();
	await page.waitForURL(`${server.url}/`);
	assert.equal((await server.db.getSettings()).onboardingCompleted, true);
	assert.equal((await server.auth.resolveModelRef())?.provider, "plugin.planet");
}
