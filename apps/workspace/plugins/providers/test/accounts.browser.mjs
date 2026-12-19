import assert from "node:assert/strict";
import { fauxProvider } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkAccounts(page, server) {
	await page.setViewportSize({ width: 1200, height: 820 });
	const provider = "anthropic";
	const model = fauxProvider({ provider, models: [{ id: "fixture", name: "Local access test" }] });
	const codes = [];
	let firstSignIn = true;
	server.auth.models.setProvider({
		...model.provider,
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
	await open.click();
	await button("Test device sign-in").click();
	await code.waitFor();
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
	const cancelled = page.waitForResponse((r) => r.url().endsWith("/cancel"));
	await button("Cancel").click();
	assert.equal((await cancelled).status(), 200);
	assert.deepEqual(codes, []);
	await open.click();
	const submit = "**/api/ai/oauth/*/submit";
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
		await code.waitFor();
		lateReply = page.waitForResponse(submit);
	} finally {
		retry.resolve();
	}
	await lateReply;
	await code.fill("demo");
	await button("Continue").click();
	await dialog.getByText(/Signed in to Anthropic/).waitFor();
	await button("Done").click();
	assert.deepEqual(codes, ["wrong", "demo"]);
	const catalogue = async () => await (await page.request.get(`${server.url}/api/models/catalogue`)).json();
	const signedIn = await catalogue();
	assert(!JSON.stringify(signedIn).includes("private-token"));
	assert(signedIn.connections.some((c) => c.id === provider && c.login === "oauth" && c.ready));
	const disconnect = page.getByRole("button", { name: /Disconnect Anthropic/ });
	await disconnect.click();
	await disconnect.waitFor({ state: "hidden" });
	await page.getByRole("button", { name: /^Anthropic \(Claude\)/ }).click();
	await dialog.getByPlaceholder("sk-ant-...").fill("local-only-key");
	await button("Save key").click();
	await disconnect.waitFor();
	assert((await catalogue()).connections.some((c) => c.id === provider && c.login === "api-key"));
	await disconnect.click();
	await disconnect.waitFor({ state: "hidden" });
	for (const plan of ["Console", "Go"]) {
		const name = `OpenCode ${plan}`;
		await page.getByText(name, { exact: true }).click();
		await dialog.getByLabel("API key", { exact: true }).fill("local-only-key");
		await button("Save key").click();
		const remove = page.getByRole("button", { name: `Disconnect ${name}` });
		await remove.click();
		await remove.waitFor({ state: "hidden" });
	}
}

export async function checkEndpointDiscovery(page, server) {
	await visitPage(page, `${server.url}/settings/providers`);
	const dialog = page.getByRole("dialog");
	const custom = page.getByRole("button", { name: /^OpenAI-compatible server/ });
	const model = dialog.getByLabel("Default model ID");
	const url = dialog.getByLabel("Base URL");
	const button = (name) => dialog.getByRole("button", { name, exact: true });
	const api = `${server.url}/api/ai/endpoint/discover`;
	const release = Promise.withResolvers();
	await page.route(api, async (route) => {
		await release.promise;
		await route.fulfill({ json: { models: ["suggested-model"] } });
	});
	try {
		await custom.click();
		await Promise.all([page.waitForRequest(api), button("Discover").click()]);
		await model.fill("manual-choice");
		release.resolve();
		await button("suggested-model").waitFor();
		assert.equal(await model.inputValue(), "manual-choice");
		await url.fill("http://127.0.0.1:7654/v1");
		assert.equal(await button("suggested-model").count(), 0);
		await page.route(api, (route) => route.fulfill({ status: 503, json: { error: "Local endpoint offline" } }), {
			times: 1,
		});
		await button("Discover").click();
		await dialog.getByText(/Local endpoint offline/).waitFor();
		await dialog.getByLabel("API key (optional)").fill("local-endpoint-key");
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
		await disconnect.click();
		await disconnect.waitFor({ state: "hidden" });
	} finally {
		release.resolve();
		await page.unroute(api);
	}
}
