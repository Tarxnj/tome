import { visitPage } from "../../../test/browser/browser-host.mjs";
import assert from "node:assert/strict";
import { APP_PRESETS } from "@tome/shared";

export async function checkAppConnections(page, server) {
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
		if (String(url) !== github.url) return original(url, init);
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
		assert.equal(await dialog.getByLabel("Access token (optional)", { exact: true }).inputValue(), "");
		await dialog.getByRole("button", { name: "Choose another app" }).click();
		await dialog.getByRole("button", { name: /^Custom MCP app/ }).click();
		assert.equal(await dialog.getByLabel("Endpoint URL").inputValue(), "");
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
		await toggle("Enable GitHub", false);
		await toggle("Enable GitHub", true);
		const reconnected = page.waitForResponse((r) => r.url().endsWith("/reconnect"));
		await button("Reconnect").click();
		assert.equal((await reconnected).status(), 200);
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
		await dialog.getByLabel("Agent name").fill("Local test agent");
		await dialog.getByLabel("Base URL or Agent Card URL").fill(server.url);
		await token.fill(server.token);
		await button("Connect agent").click();
		await dialog.waitFor({ state: "hidden" });
		await toggle("Enable Local test agent", false);
		await toggle("Enable Local test agent", true);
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
		await page.keyboard.press("Escape");
		await button("Remove Local test agent").click();
		await page.getByText("No remote A2A agents connected").waitFor();
		await page.getByRole("button", { name: /MCP apps/i }).click();
		await page.setViewportSize({ width: 320, height: 720 });
		await connect.click();
		await dialog.getByRole("button", { name: /^Gmail/ }).click();
		assert.equal(await dialog.getByLabel("Mailbox access").inputValue(), "read");
		await dialog.getByLabel("Mailbox access").selectOption("compose");
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
		await dialog.getByRole("button", { name: "Set up Google sign-in" }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.getByText("Sign-in required", { exact: true }).waitFor();
		const consent = page.getByRole("link", { name: "Continue to Google" });
		await consent.waitFor();
		assert.deepEqual(new URL(await consent.getAttribute("href")).searchParams.get("scope").split(" ").sort(), [
			"https://www.googleapis.com/auth/gmail.compose",
			"https://www.googleapis.com/auth/gmail.readonly",
		]);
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
