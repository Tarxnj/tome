import { checkRemoteRecovery } from "../../a2a/test/remote-task.browser.mjs";
import { expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";
import assert from "node:assert/strict";
import { APP_PRESETS } from "@tome/shared";

async function checkGoogleEndpoints(page) {
	const dialog = page.getByRole("dialog");
	const address = dialog.getByLabel("Endpoint URL");
	const token = dialog.getByLabel("Access token", { exact: true });
	const setup = dialog.getByRole("button", { name: "Set up Google sign-in" });
	const connect = dialog.getByRole("button", { name: "Connect", exact: true });
	const notes = "https://notes.example.test/mcp";
	for (const { name, url, googleScope } of APP_PRESETS.filter((app) => app.googleScope)) {
		await page.getByRole("button", { name: "Connect app", exact: true }).click();
		await dialog.getByRole("button", { name: /^Custom MCP app/ }).click();
		await dialog.getByLabel("App name").fill(name);
		await address.fill(notes);
		await dialog.getByLabel("Connection method").selectOption("token");
		await token.fill("notes-only");
		await address.fill(url);
		assert.equal(await setup.isEnabled(), true, name);
		assert.equal(await token.count(), 0);
		await address.fill(notes);
		assert.equal(await token.inputValue(), "");
		assert.equal(await connect.isDisabled(), true);
		await token.fill("fresh-notes-token");
		assert.equal(await connect.isEnabled(), true);
		await address.fill(url);
		const [request] = await Promise.all([
			page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/apps")),
			setup.click(),
		]);
		assert.deepEqual(request.postDataJSON(), {
			name,
			url,
			transport: "http",
			command: null,
			args: [],
			env: {},
			agentIds: ["agent-tome"],
		});
		const app = page.getByRole("group", { name, exact: true });
		const consent = app.getByRole("link", { name: "Continue to Google" });
		assert.equal(new URL(await consent.getAttribute("href")).searchParams.get("scope"), googleScope);
		await app.getByRole("button", { name: `Remove ${name}` }).click();
		await app.waitFor({ state: "hidden" });
	}
}

export async function checkAppConnections(page, server) {
	await checkServerFile(page, server);
	const pinned = await server.db.createProject({ name: "Pinned notes", projectMachine: "" });
	await server.db.updateAgent("agent-tome", { pinned: false });
	await server.db.updateAgent(pinned.id, { pinned: true });
	assert.equal((await server.db.listAgents())[0].id, pinned.id);
	const original = globalThis.fetch;
	const oldId = process.env.TOME_GOOGLE_CLIENT_ID;
	process.env.TOME_GOOGLE_CLIENT_ID = "browser-fixture.apps.googleusercontent.com";
	const github = APP_PRESETS.find((app) => app.name === "GitHub");
	const seen = [];
	globalThis.fetch = (url, init) => {
		if (String(url).startsWith("https://registry.modelcontextprotocol.io/")) {
			const q = new URL(url).searchParams.get("search");
			if (q === "offline") return Promise.resolve(new Response("", { status: 503 }));
			return Promise.resolve(
				Response.json({
					servers:
						q === "notes"
							? [
									{
										_meta: { "io.modelcontextprotocol.registry/official": { status: "active" } },
										server: {
											name: "org.example/notes",
											description: "Find notes",
											remotes: [{ type: "streamable-http", url: "https://notes.example.test/mcp" }],
										},
									},
								]
							: [],
				}),
			);
		}
		if (String(url).startsWith(`${server.url}/`)) return original(url, init);
		assert.equal(String(url), github.url);
		assert.equal(new Headers(init.headers).get("authorization"), "Bearer browser-fixture");
		const rpc = JSON.parse(init.body);
		seen.push(rpc.method);
		if (rpc.id === undefined) return Promise.resolve(new Response(null, { status: 202 }));
		const result =
			rpc.method === "initialize"
				? { protocolVersion: "2025-03-26", serverInfo: { name: "GitHub fixture" }, capabilities: { tools: {} } }
				: { tools: [{ name: "list_issues", description: "List demo issues", inputSchema: { type: "object" } }] };
		return Promise.resolve(Response.json({ jsonrpc: "2.0", id: rpc.id, result }));
	};
	try {
		await visitPage(page, `${server.url}/apps`);
		await checkGoogleEndpoints(page);
		const connect = page.getByRole("button", { name: "Connect app", exact: true });
		await connect.click();
		const dialog = page.getByRole("dialog");
		for (const name of ["GitHub", "Gmail", "Google Calendar", "Google Drive", "Custom MCP app"]) {
			await dialog.getByRole("button", { name: new RegExp(`^${name}`) }).waitFor();
		}
		await dialog.getByRole("button", { name: /^GitHub/ }).click();
		assert.equal(await dialog.getByLabel("Endpoint URL").count(), 0);
		assert.equal(await dialog.getByLabel("Connection method").inputValue(), "browser");
		await dialog.getByLabel("Connection method").selectOption("token");
		await dialog.getByLabel("Access token", { exact: true }).fill("discarded");
		await dialog.getByRole("button", { name: "Choose another app" }).click();
		const search = dialog.getByRole("searchbox", { name: "Search MCP Registry" });
		for (const [term, status] of [
			["offline", /Registry is unavailable/],
			["no match", /No compatible remote/],
			["notes", /org.example\/notes/],
		]) {
			await search.fill(term);
			await dialog.getByRole("button", { name: "Search", exact: true }).click();
			await dialog.getByText(status).first().waitFor();
		}
		await dialog.getByRole("button", { name: /org.example\/notes/ }).click();
		assert.equal(await dialog.getByLabel("Endpoint URL").inputValue(), "https://notes.example.test/mcp");
		assert.equal(await dialog.getByLabel("App name").inputValue(), "org.example/notes");
		assert.deepEqual(await server.mcp.listServers(), []);
		await dialog.getByLabel("Connection method").selectOption("token");
		assert.equal(await dialog.getByLabel("Access token", { exact: true }).inputValue(), "");
		await dialog.getByRole("button", { name: "Choose another app" }).click();
		await dialog.getByRole("button", { name: /^Custom MCP app/ }).click();
		assert.equal(await dialog.getByLabel("Endpoint URL").inputValue(), "");
		const mcpUrl = dialog.getByLabel("Endpoint URL");
		await mcpUrl.fill("https://notes.example.test/mcp");
		await dialog.getByLabel("Connection method").selectOption("token");
		const bearer = dialog.getByLabel("Access token", { exact: true });
		await bearer.fill("only-for-this-app");
		await mcpUrl.fill("https://other.example.test/mcp");
		assert.equal(await bearer.inputValue(), "");
		await dialog.getByLabel("Connection type").selectOption("stdio");
		await dialog.getByLabel("Command", { exact: true }).waitFor();
		await dialog.getByLabel("App name").fill("Local reports");
		await dialog.getByLabel("Command", { exact: true }).fill("reports");
		const args = dialog.getByLabel("Arguments");
		await args.fill(String.raw`--profile "Local user" '' --path work\ folder --label='A B' ""`);
		await dialog.getByLabel(/Environment variables/).fill("KEY=one=two\nMODE=read");
		const attempts = [];
		const intercept = async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			attempts.push(route.request().postDataJSON());
			await route.fulfill({ status: 400, json: { error: "Test connection refused" } });
		};
		await page.route("**/api/apps", intercept);
		try {
			const save = dialog.getByRole("button", { name: "Connect", exact: true });
			await save.click();
			await dialog.getByRole("alert").waitFor();
			assert.deepEqual(attempts[0].args, [
				"--profile",
				"Local user",
				"",
				"--path",
				"work folder",
				"--label=A B",
				"",
			]);
			assert.deepEqual(attempts[0].env, { KEY: "one=two", MODE: "read" });
			await args.fill('--path "unfinished');
			await save.click();
			await dialog.getByText(/unclosed quote/i).waitFor({ timeout: 3000 });
			assert.equal(attempts.length, 1);
		} finally {
			await page.unroute("**/api/apps", intercept);
		}
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await connect.click();
		await dialog.getByRole("button", { name: /^GitHub/ }).click();
		await dialog.getByLabel("Connection method").selectOption("token");
		await dialog.getByLabel("Access token", { exact: true }).fill("browser-fixture");
		await dialog.getByRole("button", { name: "Connect", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.getByText("1 available tool").click();
		await page.getByText("list_issues", { exact: true }).waitFor();
		const [gh] = await server.mcp.listServers();
		assert.deepEqual(gh.agentIds, ["agent-tome"]);
		assert.equal(gh.status, "connected");
		assert.ok(seen.includes("tools/list"));
		await visitPage(page, `${server.url}/agent`);
		await page.getByRole("button", { name: "Manage tools" }).click();
		const access = page.getByRole("dialog", { name: "Tool access" });
		for (const name of ["Read files", "Write files", "Edit files", "Run commands"])
			await access.getByRole("switch", { name, exact: true, checked: true }).waitFor();
		await access.getByText("Commands can read and change files even when file tools are off.").waitFor();
		await page.getByLabel("Filter tools").selectOption("enabled");
		await page.getByLabel("Find a tool").fill("nonexistent");
		await page.getByText("No matching tools.").waitFor();
		await page.getByLabel("Find a tool").fill("");
		await access.getByRole("switch").first().click();
		await access.getByRole("button", { name: "Cancel" }).click();
		await page.getByRole("button", { name: "Manage tools" }).click();
		assert.equal(await page.getByRole("button", { name: "Save tools" }).isDisabled(), true);
		await access.getByRole("button", { name: "Cancel" }).click();
		await visitPage(page, `${server.url}/apps`);
		await page.getByText(/Workspace access ·/).click();
		const toggleAll = async (checked) => {
			const options = { name: "All profiles and projects", exact: true };
			const [saved] = await Promise.all([
				page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/api/apps/")),
				page.getByRole("checkbox", { ...options, checked: !checked }).click(),
			]);
			assert.equal(saved.status(), 200);
			await page.getByRole("checkbox", { ...options, checked }).waitFor();
		};
		await toggleAll(true);
		assert.deepEqual((await server.mcp.listServers())[0].agentIds, []);
		await toggleAll(false);
		assert.deepEqual((await server.mcp.listServers())[0].agentIds, ["agent-tome"]);
		const button = (name) => page.getByRole("button", { name, exact: true });
		const toggle = async (name, checked) => {
			const control = page.getByRole("switch", { name, exact: true });
			await control.click();
			await page.getByRole("switch", { name, exact: true, checked }).waitFor();
		};
		const githubApi = `${server.url}/api/apps/${gh.id}`;
		const notes = page.getByRole("checkbox", { name: "Pinned notes" });
		await expectActionFailure(page, notes, githubApi, "Could not update workspace access.");
		assert.deepEqual((await server.mcp.listServers())[0].agentIds, ["agent-tome"]);
		for (const checked of [true, false]) {
			await notes.click();
			await page.getByRole("checkbox", { name: "Pinned notes", checked }).waitFor();
			assert.deepEqual(
				(await server.mcp.listServers())[0].agentIds,
				checked ? ["agent-tome", pinned.id] : ["agent-tome"],
			);
		}
		await expectActionFailure(page, page.getByRole("switch", { name: "Enable GitHub" }), githubApi, "Disable failed");
		assert.equal((await server.mcp.listServers())[0].enabled, true);
		await toggle("Enable GitHub", false);
		assert.ok(await button("Reconnect").isDisabled(), "Enable an app before reconnecting it");
		await toggle("Enable GitHub", true);
		await expectActionFailure(page, button("Reconnect"), `${githubApi}/reconnect`, "Reconnect failed");
		const reconnected = page.waitForResponse((r) => r.url().endsWith("/reconnect"));
		await button("Reconnect").click();
		assert.equal((await reconnected).status(), 200);
		await expectActionFailure(page, button("Remove GitHub"), githubApi, "Remove failed");
		assert.equal((await server.mcp.listServers())[0].id, gh.id);
		await button("Remove GitHub").click();
		await button("Remove GitHub").waitFor({ state: "hidden" });
		assert.deepEqual(await server.mcp.listServers(), []);
		await page.getByRole("button", { name: /A2A Agents/ }).click();
		const openPeer = button("Connect A2A agent");
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
		});
		try {
			const copy = button("Copy Agent Card URL");
			await copy.click();
			await copy.getByText("Could not copy").waitFor({ timeout: 2500 });
		} finally {
			await page.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
		}
		await button("Connect an A2A agent").click();
		const token = dialog.getByLabel("Bearer token (optional)");
		await token.fill("discarded");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await openPeer.click();
		assert.equal(await token.inputValue(), "");
		const address = dialog.getByLabel("Base URL or Agent Card URL");
		await address.fill("https://example.invalid");
		await token.fill("only-for-this-agent");
		await address.fill(server.url);
		assert.equal(await token.inputValue(), "", "discard a bearer token when the target agent changes");
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await openPeer.click();
		assert.equal(await address.inputValue(), "");
		await dialog.getByLabel("Agent name").fill("Local test agent");
		await dialog.getByLabel("Base URL or Agent Card URL").fill(server.url);
		await token.fill(server.token);
		await expectActionFailure(page, button("Connect agent"), "**/api/a2a/peers", "Could not reach this agent.");
		const connecting = Promise.withResolvers();
		await page.route(
			"**/api/a2a/peers",
			async (route) => {
				await connecting.promise;
				await route.continue();
			},
			{ times: 1 },
		);
		try {
			await button("Connect agent").click();
			await button("Connecting…").waitFor();
			assert.equal(await address.isDisabled(), true);
			assert.equal(await token.isDisabled(), true);
			await page.keyboard.press("Escape");
			assert.equal(await dialog.isVisible(), true);
		} finally {
			connecting.resolve();
		}
		await dialog.waitFor({ state: "hidden" });
		await expectActionFailure(
			page,
			page.getByRole("switch", { name: "Enable Local test agent" }),
			"**/api/a2a/peers/*",
			"Could not change peer access.",
		);
		await toggle("Enable Local test agent", false);
		assert.ok(await button("Refresh").isEnabled(), "A disabled peer can still refresh its card");
		await toggle("Enable Local test agent", true);
		await expectActionFailure(page, button("Refresh"), "**/api/a2a/peers/*/refresh", "Refresh failed");
		const refreshed = page.waitForResponse((r) => r.url().endsWith("/refresh"));
		await button("Refresh").click();
		assert.equal((await refreshed).status(), 200);
		await button("Send task").click();
		await dialog.getByLabel("Remote request").fill("What is the project name?");
		await button("Send to agent").click();
		await dialog.getByText("Studio responded remotely.", { exact: true }).waitFor({ timeout: 8000 });
		const remoteId = (await dialog.getByText(/^Task ID · /).textContent()).split(" · ")[1];
		await button("New request").click();
		await button("Find by task ID").click();
		await dialog.getByLabel("Task ID").fill(remoteId);
		await button("Check status").click();
		await dialog.getByText("Studio responded remotely.", { exact: true }).waitFor({ timeout: 8000 });
		await checkRemoteRecovery(page, dialog);
		await page.keyboard.press("Escape");
		await expectActionFailure(page, button("Remove Local test agent"), "**/api/a2a/peers/*", "Peer removal failed");
		await button("Remove Local test agent").click();
		await page.getByText("No remote A2A agents connected").waitFor();
		await page.getByRole("button", { name: /MCP apps/i }).click();
		await page.setViewportSize({ width: 320, height: 720 });
		await connect.click();
		await dialog.getByRole("button", { name: /^Gmail/ }).click();
		assert.equal(await dialog.getByLabel("Mailbox access").inputValue(), "read");
		await dialog.getByLabel("Mailbox access").selectOption("compose");
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
		await expectActionFailure(
			page,
			dialog.getByRole("button", { name: "Set up Google sign-in" }),
			"**/api/apps/*/google-sign-in",
			"Sign-in unavailable",
		);
		await dialog.waitFor({ state: "hidden" });
		await page.getByText("Sign-in required", { exact: true }).waitFor();
		await button("Sign in to Google").click();
		const consent = page.getByRole("link", { name: "Continue to Google" });
		await consent.waitFor();
		assert.deepEqual(new URL(await consent.getAttribute("href")).searchParams.get("scope").split(" ").sort(), [
			"https://www.googleapis.com/auth/gmail.compose",
			"https://www.googleapis.com/auth/gmail.readonly",
		]);
		await consent.evaluate((el) => el.addEventListener("click", (e) => e.preventDefault(), { once: true }));
		await consent.click();
		await consent.waitFor({ state: "hidden" });
		await visitPage(page, `${server.url}/apps`);
		const signIn = button("Sign in to Google");
		await expectActionFailure(page, signIn, "**/api/apps/*/google-sign-in", "Google sign-in failed");
		await signIn.click();
		await consent.waitFor();
		assert.equal(await page.getByText("Google sign-in failed").count(), 0);
		await connect.click();
		await dialog.getByRole("button", { name: /^Google Calendar/ }).click();
		await button("Set up Google sign-in").click();
		await dialog.waitFor({ state: "hidden" });
		await button("Sign in to Google").waitFor();
		assert.equal(
			new URL(await consent.getAttribute("href")).searchParams.get("scope"),
			"https://www.googleapis.com/auth/calendar.readonly",
		);
		const reconnect = "**/api/apps/*/reconnect";
		const first = Promise.withResolvers();
		const second = Promise.withResolvers();
		const requests = [first, second];
		await page.route(reconnect, (route) => requests.shift().resolve(route));
		await button("Reconnect").first().click();
		const earlier = await first.promise;
		await button("Reconnect").click();
		const later = await second.promise;
		assert.equal(await button("Connecting…").count(), 2);
		await later.fulfill({ status: 503, json: { error: "Second app unavailable" } });
		await page.getByText("Second app unavailable").waitFor();
		assert.equal(await button("Connecting…").isDisabled(), true);
		await earlier.fulfill({ status: 503, json: { error: "First app unavailable" } });
		await page.getByText("First app unavailable").waitFor();
		assert.equal(await button("Reconnect").count(), 2);
		await page.unroute(reconnect);
		delete process.env.TOME_GOOGLE_CLIENT_ID;
		await connect.click();
		await dialog.getByRole("button", { name: /^Google Drive/ }).click();
		await button("Set up Google sign-in").click();
		const registration = page.getByRole("dialog", { name: "Set up Google sign-in" });
		await registration.waitFor({ timeout: 5000 });
		const id = registration.getByLabel("Client ID", { exact: true });
		const secret = registration.getByLabel("Client secret", { exact: true });
		const confirm = registration.getByRole("button", { name: "Save and connect" });
		assert.equal(await confirm.isDisabled(), true);
		const clientHelp = registration.getByRole("link", { name: "Register a Google client" });
		const setupUrl = new URL(await clientHelp.getAttribute("href"));
		assert.equal(setupUrl.host, "console.cloud.google.com");
		assert.equal(setupUrl.searchParams.get("isAgent"), "true");
		await registration.getByRole("button", { name: "Copy callback address" }).waitFor();
		assert.equal(await secret.getAttribute("type"), "password");
		await id.fill("desktop-only.apps.googleusercontent.com");
		await secret.fill("fake-desktop-secret");
		await registration.getByText(`${server.url}/google-workspace-callback`).waitFor();
		assert.equal(await registration.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
		await confirm.click();
		await registration.waitFor({ state: "hidden" });
		const driveLink = page.locator('a[href*="desktop-only.apps.googleusercontent.com"]');
		await driveLink.waitFor();
		assert.equal((await driveLink.getAttribute("href")).includes("fake-desktop-secret"), false);
		assert.ok(!(await page.locator("body").innerText()).includes("fake-desktop-secret"));
		const drive = (await server.mcp.listServers()).find((app) => app.name === "Google Drive");
		assert.equal(drive.clientSetup, "saved");
		assert.equal(JSON.stringify(drive).includes("fake-desktop-secret"), false);
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
	} finally {
		globalThis.fetch = original;
		if (oldId === undefined) delete process.env.TOME_GOOGLE_CLIENT_ID;
		else process.env.TOME_GOOGLE_CLIENT_ID = oldId;
		for (const app of await server.mcp.listServers()) await server.mcp.removeServer(app.id);
		await server.db.deleteAgent(pinned.id);
		await page.setViewportSize({ width: 1360, height: 870 });
	}
}

async function checkServerFile(page, server) {
	await visitPage(page, `${server.url}/apps`);
	const dialog = page.getByRole("dialog");
	const payloads = [];
	const intercept = async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		payloads.push(route.request().postDataJSON());
		await route.fulfill({ status: 400, json: { error: "Check the command." } });
	};
	await page.route("**/api/apps", intercept);
	try {
		await page.getByRole("button", { name: "Connect app", exact: true }).click();
		const files = dialog.getByLabel("Choose mcp.json");
		const pick = (text) =>
			files.setInputFiles({ name: "mcp.json", mimeType: "application/json", buffer: Buffer.from(text) });
		const select = dialog.getByText("Use an mcp.json file", { exact: true });
		await select.click();
		await pick(" ".repeat(1024 * 1024 + 1));
		await dialog.getByText(/no larger than/).waitFor();
		await pick("unfinished");
		await dialog.getByText("Choose a valid JSON file.").waitFor();
		const json = JSON.stringify({
			mcpServers: {
				...Object.fromEntries(
					Array.from({ length: 24 }, (_, i) => [`Saved ${i}`, { url: `https://test.example/${i}` }]),
				),
				Docs: { url: "https://docs.test/mcp", oauth: { clientId: "registered-app" } },
				Reports: {
					command: "reports",
					cwd: "/team/reports",
					args: ["--mode", "test case", ""],
					env: { TOKEN: "keep-hidden" },
				},
				Cloud: { url: "https://example.test/mcp", headers: { Authorization: "Bearer stored-token" } },
				Unavailable: { command: "restricted", enabled: false },
			},
		});
		await pick(json);
		await dialog.getByText("Disabled in this file.").waitFor();
		assert.doesNotMatch(await dialog.innerText(), /keep-hidden|stored-token/);
		await dialog.getByRole("button", { name: "Review Cloud" }).click();
		const url = dialog.getByLabel("Endpoint URL");
		assert.equal(await url.inputValue(), "https://example.test/mcp");
		const token = dialog.getByLabel("Access token", { exact: true });
		assert.equal(await token.inputValue(), "stored-token");
		assert.equal(await token.getAttribute("type"), "password");
		await url.fill("https://other.example.test/mcp");
		assert.equal(await token.inputValue(), "");
		await dialog.getByRole("button", { name: "Choose another app" }).click();
		await select.click();
		await pick(json);
		await dialog.getByRole("button", { name: "Review Docs" }).click();
		const registered = dialog.getByLabel("Public client ID");
		await registered.waitFor({ timeout: 3000 });
		assert.equal(await registered.inputValue(), "registered-app");
		await url.fill("https://other.example.test/mcp");
		assert.equal(await registered.inputValue(), "");
		await dialog.getByRole("button", { name: "Choose another app" }).click();
		await select.click();
		await pick(json);
		await dialog.getByRole("button", { name: "Review Reports" }).click();
		const command = dialog.getByLabel("Command", { exact: true });
		assert.equal(await command.inputValue(), "reports");
		assert.equal(await command.isEditable(), false);
		const folder = dialog.getByLabel("Working folder (optional)", { exact: true });
		assert.equal(await folder.inputValue(), "/team/reports");
		assert.equal(await folder.isEditable(), false);
		assert.equal(await dialog.evaluate((node) => node.scrollTop), 0);
		assert.equal(await dialog.evaluate((node) => node.contains(document.activeElement)), true);
		assert.equal(await dialog.getByRole("button", { name: "Choose folder" }).count(), 0);
		assert.doesNotMatch(await dialog.innerText(), /keep-hidden/);
		assert.equal(payloads.length, 0);
		assert.deepEqual(await server.mcp.listServers(), []);
		const submit = dialog.getByRole("button", { name: "Connect", exact: true });
		await submit.click();
		await dialog.getByRole("alert").waitFor();
		assert.deepEqual(payloads, [
			{
				name: "Reports",
				transport: "stdio",
				url: null,
				command: "reports",
				cwd: "/team/reports",
				args: ["--mode", "test case", ""],
				env: { TOKEN: "keep-hidden" },
				agentIds: ["agent-tome"],
			},
		]);
		await dialog.getByRole("button", { name: "Remove variables and edit command" }).click();
		assert.equal(await command.isEditable(), true);
		assert.equal(await folder.isEditable(), true);
		await dialog.getByRole("button", { name: "Choose folder" }).click();
		const tree = dialog.getByRole("region", { name: "Folders on the host" });
		await tree.getByRole("button", { name: "Workspaces" }).click();
		await tree.getByRole("button", { name: "default", exact: true }).click({ timeout: 5000 });
		await tree.getByRole("button", { name: "Use this folder" }).click();
		assert.match(await folder.inputValue(), /workspaces[\\/]default$/);
		const env = dialog.getByLabel(/Environment variables/);
		assert.equal(await env.inputValue(), "");
		await env.fill("INVALID");
		await submit.click();
		await dialog.getByText(/Enter each environment variable/).waitFor();
		assert.equal(payloads.length, 1);
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
	} finally {
		await page.unroute("**/api/apps", intercept);
	}
}
