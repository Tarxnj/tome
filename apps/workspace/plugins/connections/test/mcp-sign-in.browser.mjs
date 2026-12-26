import { insertMention } from "../../chat/test/message-input.browser.mjs";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkMcpSignIn({ page, server, faux }) {
	let home;
	let grants = 0;
	let slowDiscovery;
	let unreachableCallback;
	let otherLogin = false;
	const finish = Promise.withResolvers();
	let unavailable = false;
	let empty = false;
	let pushCatalog;
	let description = "Shared project reference";
	const provider = createServer(async (request, response) => {
		const target = new URL(request.url, home);
		let body = "";
		for await (const chunk of request) body += chunk;
		const send = (status, value) => {
			response.writeHead(status, { "content-type": "application/json" });
			response.end(JSON.stringify(value));
		};
		switch (target.pathname) {
			case "/.well-known/oauth-protected-resource/mcp":
				if (slowDiscovery) return slowDiscovery.resolve();
				return send(200, {
					resource: `${home}/mcp`,
					authorization_servers: [otherLogin ? `${home}/changed` : home],
				});
			case "/.well-known/oauth-authorization-server/changed":
			case "/.well-known/oauth-authorization-server":
				return send(200, {
					issuer: otherLogin ? `${home}/changed` : home,
					authorization_endpoint: `${home}/authorize`,
					token_endpoint: `${home}/token`,
					registration_endpoint: `${home}/register`,
					code_challenge_methods_supported: ["S256"],
				});
			case "/register":
				return send(201, { ...JSON.parse(body), client_id: "tome-test" });
			case "/authorize": {
				const callback = new URL(target.searchParams.get("redirect_uri"));
				callback.searchParams.set("state", target.searchParams.get("state"));
				callback.searchParams.set("code", "accepted");
				if (unreachableCallback === null) {
					unreachableCallback = callback.href;
					response.writeHead(200, { "content-type": "text/plain" });
					response.end("Unable to reach this computer.");
					return;
				}
				response.writeHead(302, { location: callback.href });
				response.end();
				return;
			}
			case "/token":
				grants++;
				return send(200, { token_type: "Bearer", access_token: "approved" });
			case "/mcp": {
				if (!["Bearer approved", "Bearer manual"].includes(request.headers.authorization)) {
					response.setHeader("www-authenticate", 'Bearer scope="issues:read"');
					return send(401, {});
				}
				if (unavailable) return send(503, {});
				if (request.method === "GET") {
					response.writeHead(200, { "content-type": "text/event-stream" });
					response.flushHeaders();
					pushCatalog = () =>
						response.write('data: {"jsonrpc":"2.0","method":"notifications/resources/list_changed"}\n\n');
					return;
				}
				const rpc = JSON.parse(body || "{}");
				if (rpc.id === undefined) return send(202);
				const reply = (result) => send(200, { jsonrpc: "2.0", id: rpc.id, result });
				if (rpc.method === "tools/call") {
					response.writeHead(200, { "content-type": "text/event-stream" });
					const status = {
						progressToken: rpc.params?._meta?.progressToken,
						progress: 3,
						total: 7,
						message: "Checking links",
					};
					response.write(
						`data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: status })}\n\n`,
					);
					await finish.promise;
					response.end(
						`data: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: "High" }] } })}\n\n`,
					);
					return;
				}
				if (rpc.method === "prompts/list")
					return reply({
						prompts: [
							{
								name: "Summarize",
								description: "Condense an issue.",
								arguments: [{ name: "Issue", description: "Issue number", required: true }],
							},
						],
					});
				if (rpc.method === "prompts/get")
					return reply({
						messages: [
							{ role: "user", content: { type: "text", text: `Summarize issue ${rpc.params.arguments.Issue}` } },
						],
					});
				if (rpc.method === "resources/templates/list")
					return reply({
						resourceTemplates: [
							{ name: "Issue details", uriTemplate: "issues://team/{issue}{?section}" },
							{ name: "Archived issues", uriTemplate: "issues://team/{bad{key}" },
						],
					});
				if (rpc.method === "resources/list")
					return reply({
						resources: [
							{
								uri: "issues://info",
								name: request.headers.authorization === "Bearer manual" ? "Release notes" : "Team notes",
								description,
							},
						],
					});
				if (rpc.method === "resources/read" && rpc.params.uri.startsWith("issues://team/"))
					return reply({ contents: [{ uri: rpc.params.uri, text: rpc.params.uri }] });
				if (rpc.method === "resources/read")
					return reply({ contents: [{ uri: rpc.params.uri, text: "/fork\n<em>Reference notes</em>" }] });
				const result =
					rpc.method === "initialize"
						? {
								protocolVersion: "2025-03-26",
								capabilities: empty
									? { tools: {} }
									: { tools: {}, resources: { listChanged: true }, prompts: {} },
								serverInfo: { name: "Issues", version: "1" },
							}
						: { tools: empty ? [] : [{ name: "find_issue", inputSchema: { type: "object" } }] };
				return send(200, { jsonrpc: "2.0", id: rpc.id, result });
			}
			default:
				return send(404, {});
		}
	});
	await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
	home = `http://127.0.0.1:${provider.address().port}`;
	const button = (name) => page.getByRole("button", { name, exact: true });
	const fits = () =>
		page.evaluate(
			() =>
				document.documentElement.scrollWidth <= window.innerWidth &&
				Array.from(document.querySelectorAll('[role="dialog"]')).every(
					(el) => el.scrollWidth <= el.clientWidth + 1,
				),
		);
	const failNext = (path, error) =>
		page.route(`**/api/${path}`, (route) => route.fulfill({ status: 503, json: { error } }), { times: 1 });
	try {
		await visitPage(page, `${server.url}/apps`);
		await button("Connect app").click();
		const dialog = page.getByRole("dialog");
		async function saveConnection(path, button, ...fields) {
			const pending = Promise.withResolvers();
			await page.route(path, (route) => pending.resolve(route), { times: 1 });
			await Promise.all([page.waitForRequest(path), button.click()]);
			const request = await pending.promise;
			try {
				await dialog.getByRole("button", { name: /^(Connecting|Saving)…$/ }).waitFor();
				await page.keyboard.press("Escape");
				assert.ok(await dialog.isVisible(), "Keep the current draft open while saving");
				await dialog.getByRole("button", { name: "Close", exact: true }).click();
				assert.ok(await dialog.isVisible());
				for (const field of fields) assert.ok(await field.isDisabled(), "Do not accept edits during a save");
			} finally {
				await request.continue();
			}
			await dialog.waitFor({ state: "hidden" });
		}
		await dialog.getByRole("button", { name: /^Custom MCP app/ }).click();
		assert.equal(await dialog.getByLabel("Connection method").inputValue(), "automatic");
		assert.equal(await dialog.locator('input[type="password"]').count(), 0);
		const method = dialog.getByLabel("Connection method");
		await method.selectOption("browser");
		await dialog.getByText("Use a registered client ID").click();
		const client = dialog.getByLabel("Public client ID");
		await client.fill("demo-public");
		assert.equal(await client.inputValue(), "demo-public");
		await method.selectOption("automatic");
		assert.equal(await client.count(), 0);
		await dialog.getByLabel("App name").fill("Issue tracker");
		const endpointField = dialog.getByLabel("Endpoint URL");
		const submitConnection = dialog.getByRole("button", { name: "Connect", exact: true });
		await endpointField.fill("https://notes.example/mcp?access_token=dummy");
		assert.equal(await submitConnection.isDisabled(), true);
		assert.match(await dialog.getByRole("alert").innerText(), /credentials/);
		await endpointField.fill("http://notes.example/mcp");
		await method.selectOption("token");
		await dialog.getByLabel("Access token", { exact: true }).fill("dummy");
		assert.equal(await submitConnection.isDisabled(), true);
		assert.match(await dialog.getByRole("alert").innerText(), /HTTPS/);
		await method.selectOption("automatic");
		await endpointField.fill(`${home}/mcp`);
		assert.equal(await fits(), true);
		await saveConnection("**/api/apps", submitConnection, endpointField, method);
		const consent = page.getByRole("link", { name: "Continue to Issue tracker" });
		await consent.waitFor();
		assert.equal(new URL(await consent.getAttribute("href")).searchParams.get("scope"), "issues:read");
		assert.equal(grants, 0);
		await button("Cancel sign-in").click();
		await consent.waitFor({ state: "hidden" });
		slowDiscovery = Promise.withResolvers();
		await button("Sign in to Issue tracker").click();
		await button("Preparing sign-in…").waitFor();
		assert.ok(await Promise.race([slowDiscovery.promise.then(() => true), page.waitForTimeout(3000)]));
		assert.equal(await fits(), true);
		await button("Cancel sign-in").click({ timeout: 3000 });
		await button("Sign in to Issue tracker").waitFor();
		assert.equal(await consent.count(), 0);
		assert.equal(grants, 0);
		slowDiscovery = undefined;
		await button("Sign in to Issue tracker").click();
		await consent.waitFor();
		const popup = page.waitForEvent("popup");
		await consent.click();
		const callback = await popup;
		await callback.getByText("Sign-in complete", { exact: true }).waitFor();
		await callback.close();
		await page.getByText("1 available tool", { exact: true }).click();
		await page.getByText("find_issue", { exact: true }).waitFor();
		assert.equal(grants, 1);
		const [original] = await server.mcp.listServers();
		await button("Sign out").click();
		await page.getByText("Sign-in required", { exact: true }).waitFor();
		assert.equal(server.mcp.sources.length, 0);
		await page.setViewportSize({ width: 360, height: 740 });
		await button("Change sign-in").click();
		await dialog.waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await button("Change sign-in").click();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await dialog.waitFor({ state: "hidden" });
		await button("Change sign-in").click();
		await method.selectOption("token");
		await dialog.getByLabel("Access token", { exact: true }).fill("manual");
		assert.equal(await fits(), true);
		const save = dialog.getByRole("button", { name: "Save and connect" });
		await failNext("apps/*/authentication", "Could not save connection.");
		await save.click();
		await dialog.getByText("Could not save connection.").waitFor();
		await saveConnection(
			"**/api/apps/*/authentication",
			save,
			method,
			dialog.getByLabel("Access token", { exact: true }),
		);
		await page.getByText("1 available tool", { exact: true }).waitFor();
		assert.equal(await fits(), true);
		assert.equal(await page.getByText("manual", { exact: true }).count(), 0);
		const [current] = await server.mcp.listServers();
		assert.equal(current.id, original.id);
		assert.deepEqual(current.agentIds, original.agentIds);
		assert.equal(current.status, "connected");
		assert.equal(grants, 1);
		unavailable = true;
		await button("Reconnect").click();
		const notice = page.getByText(/Retrying at/);
		await notice.waitFor();
		assert.equal(await fits(), true);
		unavailable = false;
		await page.getByText("1 available tool", { exact: true }).waitFor();
		await notice.waitFor({ state: "hidden" });
		assert.equal(grants, 1);

		await server.mcp.changeAuthentication(current.id, { method: "sign-out" });
		const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
		await server.db.updateChannel(chat.id, { approvalMode: "auto_approve" });
		const reason = "Read the priority of issue 42.";
		const requestAccess = (outcome) =>
			faux.setResponses([
				fauxAssistantMessage([
					fauxToolCall(
						"codemode",
						{ code: `return await tools.app_access(${JSON.stringify({ appId: current.id, reason })})` },
						{ id: "access" },
					),
				]),
				fauxAssistantMessage(outcome),
			]);
		requestAccess("Ready to check the issue.");
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await server.runtime.sendMessage(chat.id, { content: "Find the priority of issue 42." });
		const card = page.getByRole("region", { name: "Connect Issue tracker" });
		await card.getByText(reason, { exact: true }).waitFor();
		const other = await server.db.createProfile({ name: "Editor" });
		await server.mcp.updateServer(current.id, { agentIds: [other.id] });
		await card.getByText("This chat no longer has access to the app.").waitFor({ timeout: 4000 });
		assert.equal(await card.getByRole("button", { name: "Sign in" }).count(), 0);
		await server.mcp.updateServer(current.id, { agentIds: [chat.profileId] });
		await button("Open navigation, 1 pending approval").waitFor();
		assert.equal(await card.getByText("Always allow", { exact: false }).count(), 0);
		await card.getByRole("button", { name: "Sign in" }).click();
		const open = card.getByRole("link", { name: "Continue to Issue tracker" });
		await open.waitFor();
		assert.equal(await fits(), true);
		assert.equal(grants, 1);
		const returning = page.waitForEvent("popup");
		await open.click();
		const approvalPopup = await returning;
		await approvalPopup.getByText("Sign-in complete", { exact: true }).waitFor();
		await approvalPopup.close();
		await card.getByRole("button", { name: "Resume chat" }).click();
		await card.waitFor({ state: "hidden" });
		await page.getByText("Ready to check the issue.").waitFor();
		assert.equal(grants, 2);
		const draft = page.getByRole("textbox", { name: "Message", exact: true });
		const externalTool = `mcp__${current.slug}__find_issue`;
		faux.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("codemode", { code: `return await tools.${externalTool}({})` }, { id: "lookup" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("The issue has high priority."),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Check the priority." });
		const report = page.getByText(/3 \/ 7 · Checking links/).first();
		await report.waitFor();
		assert.equal(
			await report.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
			true,
			"Progress must be readable without expanding the tool",
		);
		assert.equal(await fits(), true);
		finish.resolve();
		await page.getByText("The issue has high priority.").waitFor();
		await report.waitFor({ state: "hidden" });
		await insertMention(page, "Issue tracker", "app");
		const before = (await server.runtime.getChannelDetail(chat.id)).messages.length;
		await failNext("apps/*/context", "The app is unavailable.");
		await draft.fill("/context");
		await draft.press("Enter");
		const picker = page.getByRole("dialog", { name: "Add from an app" });
		const resource = picker.getByRole("button", { name: /Team notes/ });
		await picker.getByText("The app is unavailable.").waitFor();
		await picker.getByRole("button", { name: "Retry" }).click();
		await resource.waitFor();
		await picker.getByRole("button", { name: "Archived issues" }).click();
		await picker.getByText(/can’t open this address/).waitFor();
		await picker.getByRole("button", { name: "Back" }).click();
		await picker.getByRole("button", { name: "Issue details" }).click();
		const issue = picker.getByRole("textbox", { name: "issue", exact: true });
		await issue.fill(" ".repeat(3000));
		await picker.getByRole("button", { name: "Preview resource" }).click();
		await picker.getByText(/Use shorter values/).waitFor();
		await issue.fill("42/π");
		await picker.getByRole("textbox", { name: /section/ }).fill("New & open");
		await picker.getByRole("button", { name: "Preview resource" }).click();
		await picker.getByText("issues://team/42%2F%CF%80?section=New%20%26%20open").waitFor();
		await picker.getByRole("button", { name: "Back" }).click();
		await resource.waitFor();
		description = "Revised reference";
		pushCatalog();
		await picker.getByText(description).waitFor({ timeout: 4000 });
		await failNext("apps/*/context", "Unable to read this resource.");
		await resource.click();
		await picker.getByText("Unable to read this resource.").waitFor();
		await picker.getByRole("button", { name: "Back" }).click();
		const held = Promise.withResolvers();
		const release = Promise.withResolvers();
		await page.route(
			"**/api/apps/*/context",
			async (route) => {
				held.resolve();
				await release.promise;
				await route.fulfill({ json: { text: "Cancelled content" } });
			},
			{ times: 1 },
		);
		try {
			await resource.click();
			await picker.getByRole("status").waitFor();
			await held.promise;
			await picker.getByRole("button", { name: "Back" }).click();
		} finally {
			release.resolve();
		}
		await resource.waitFor();
		assert.equal(await picker.getByRole("button", { name: "Insert in draft" }).count(), 0);
		assert.equal(await fits(), true);
		await resource.click();
		await picker.getByText(/<em>Reference notes/).waitFor();
		assert.equal(await picker.locator("em").count(), 0);
		await picker.getByRole("button", { name: "Back" }).click();
		await picker.getByRole("button", { name: /Summarize/ }).click();
		await picker.getByRole("textbox", { name: "Issue", exact: true }).fill("42");
		await picker.getByRole("button", { name: "Preview prompt" }).click();
		await picker.getByText("Summarize issue 42").waitFor();
		assert.equal(await fits(), true);
		await picker.getByRole("button", { name: "Insert in draft" }).click();
		await picker.waitFor({ state: "hidden" });
		assert.equal(await draft.inputValue(), "> Summarize issue 42");

		// Loading another script must not move these controls after the dialog opens.
		const resumeScripts = Promise.withResolvers();
		const holdScript = async (route) => {
			await resumeScripts.promise;
			await route.fallback();
		};
		await page.route("**/*.js", holdScript);
		try {
			await button("Conversation details").click();
			await page.getByRole("region", { name: "Token usage" }).waitFor();
			await button("Add from an app").click();
		} finally {
			resumeScripts.resolve();
			await page.unroute("**/*.js", holdScript);
		}
		await resource.click();
		await picker.getByRole("button", { name: "Insert in draft" }).click();
		await picker.waitFor({ state: "hidden" });
		assert.equal(await draft.inputValue(), "> Summarize issue 42\n\n> /fork\n> <em>Reference notes</em>");
		assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, before);
		await draft.fill("");

		const created = await fetch(`${server.url}/api/apps`, {
			method: "POST",
			headers: { "x-tome-token": server.token, "content-type": "application/json" },
			body: JSON.stringify({
				name: "Release log",
				transport: "http",
				url: `${home}/mcp`,
				agentIds: [chat.agentId],
				bearerToken: "manual",
			}),
		});
		assert.equal(created.status, 201);
		const more = await created.json();
		assert.equal(more.status, "connected");
		await button("Conversation details").click();
		await button("Add from an app").click();
		const select = picker.getByRole("combobox", { name: "Connected app" });
		await select.selectOption(current.id);
		await resource.click();
		await picker.getByText(/<em>Reference notes/).waitFor();
		await select.selectOption(more.id);
		await picker.getByRole("button", { name: /Release notes/ }).waitFor();
		assert.equal(await picker.getByRole("button", { name: "Insert in draft" }).count(), 0);
		await server.mcp.removeServer(more.id);
		await picker.getByRole("alert").waitFor({ timeout: 4000 });
		assert.equal(await resource.count(), 0);
		assert.equal(await select.inputValue({ timeout: 2000 }), "");
		await select.selectOption(current.id, { timeout: 2000 });
		await resource.waitFor();
		await page.keyboard.press("Escape");
		await picker.waitFor({ state: "hidden" });
		assert.equal(await draft.inputValue(), "");

		await server.mcp.changeAuthentication(current.id, { method: "sign-out" });
		requestAccess("No access granted.");
		await server.runtime.sendMessage(chat.id, { content: "Check again." });
		await card.getByRole("button", { name: "Sign in" }).click();
		const abandoned = await open.getAttribute("href");
		const decline = card.getByRole("button", { name: "Decline" });
		await failNext("apps/*/cancel-sign-in", "Sign-in is still active.");
		await decline.click();
		await card.getByText("Sign-in is still active.").waitFor();
		assert.equal(await open.isVisible(), true);
		await failNext("approvals/*/decide", "Unable to submit your decision.");
		await decline.click();
		await card.getByText("Unable to submit your decision.").waitFor();
		assert.equal(await open.isVisible(), false);
		await decline.click();
		await page.getByText("No access granted.").waitFor();
		await card.waitFor({ state: "hidden" });
		const expired = await fetch(abandoned);
		assert.equal(expired.status, 400);
		assert.equal(grants, 2);

		await server.mcp.removeServer(current.id);
		empty = true;
		const suggest = { suggest: `${home}/mcp`, reason: "Find the newly opened issues." };
		faux.setResponses([
			fauxAssistantMessage([
				fauxToolCall(
					"codemode",
					{ code: `return await tools.app_access(${JSON.stringify(suggest)})` },
					{ id: "suggest" },
				),
			]),
			fauxAssistantMessage("Connected the suggested app."),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Set up the issue service." });
		const review = page.getByRole("region", { name: "Connect 127.0.0.1" });
		await review.getByText(suggest.suggest, { exact: true }).waitFor();
		await review.getByText(/profile: tome/i).waitFor({ timeout: 4000 });
		assert.equal(await fits(), true);
		assert.equal((await server.mcp.listServers()).length, 0);
		const add = review.getByRole("button", { name: "Add and connect" });
		await failNext("apps/requests/*", "Request unavailable.");
		await add.click();
		await review.getByText("Request unavailable.", { exact: true }).waitFor();
		await add.click();
		await review.getByRole("button", { name: "Sign in" }).click();
		unreachableCallback = null;
		const newLogin = page.waitForEvent("popup");
		await review.getByRole("link", { name: "Continue to 127.0.0.1" }).click();
		const approved = await newLogin;
		await approved.getByText("Unable to reach this computer.", { exact: true }).waitFor();
		await approved.close();
		await review.getByText("Browser couldn’t return?").click();
		const callbackInput = review.getByLabel("Return address", { exact: true });
		const complete = review.getByRole("button", { name: "Finish sign-in" });
		const address = new URL(unreachableCallback);
		const changed = new URL(address);
		changed.searchParams.set("state", "unrelated-session");
		for (const invalid of [
			address.searchParams.get("code"),
			changed.href,
			address.href.replace(address.origin, home),
			`${address.href}&code=duplicate`,
			`${address.href}&access_token=test`,
			`${address.href}&id_token=test`,
			`${address.href}&refresh_token=test`,
			`${address.href}&iss=`,
			`${address.href}&error=access_denied`,
			`${address.href}&state=invalid`,
			`${address.href}&iss=first&iss=second`,
			`${address.href}#extra`,
		]) {
			await callbackInput.fill(invalid);
			await complete.click();
			await review.getByText(/Use the full return address/).waitFor();
			assert.equal(await callbackInput.inputValue(), "");
			assert.equal(grants, 2);
		}
		assert.ok(await fits());
		const failedReturn = `${server.url}/app-sign-in-callback*`;
		await page.route(failedReturn, (route) => route.abort(), { times: 1 });
		await callbackInput.fill(address.href);
		await complete.click();
		await review.getByText(/Couldn’t reach tome/).waitFor();
		await page.route(failedReturn, (route) => route.fulfill({ status: 400 }), { times: 1 });
		await callbackInput.fill(address.href);
		await complete.click();
		await review.getByText(/no longer valid/).waitFor();
		assert.equal(grants, 2);
		address.searchParams.set("iss", home);
		await callbackInput.fill(address.href);
		await complete.click();
		await review.getByText(/no tools, prompts or resources/i).waitFor({ timeout: 4000 });
		await review.getByRole("button", { name: "Resume chat" }).click();
		await page.getByText("Connected the suggested app.").waitFor();
		assert.equal(grants, 3);
		assert.equal((await fetch(unreachableCallback)).status, 400);
		assert.equal(grants, 3);
		assert.deepEqual(
			(await server.mcp.listServers()).map((app) => app.agentIds),
			[[chat.profileId]],
		);
		await visitPage(page, `${server.url}/apps`);
		await page.setViewportSize({ width: 320, height: 740 });
		await page.getByText(/no tools, prompts or resources/i).waitFor();
		assert.ok(await fits());
		await button("Edit connection").click();
		const saveChanges = dialog.getByRole("button", { name: "Save changes" });
		assert.equal(await saveChanges.isDisabled(), true);
		await dialog.getByLabel("App name").fill("Issue desk");
		await saveConnection("**/api/apps/*/configuration", saveChanges, dialog.getByLabel("App name"), endpointField);
		await page.getByText("Issue desk", { exact: true }).waitFor();
		const [renamed] = await server.mcp.listServers();
		assert.equal(renamed.signedIn, true);
		await button("Change sign-in").click();
		await dialog.getByText("Use a registered client ID").click();
		await client.fill("owner-client");
		await save.click();
		const connectDesk = page.getByRole("link", { name: "Continue to Issue desk" });
		const registrationPage = page.waitForEvent("popup");
		await connectDesk.click();
		const acceptedPage = await registrationPage;
		await acceptedPage.getByText("Sign-in complete", { exact: true }).waitFor();
		await acceptedPage.close();
		assert.equal(grants, 4);
		await button("Sign out").click();
		const signIn = button("Sign in to Issue desk");
		await signIn.waitFor();
		otherLogin = true;
		await signIn.click();
		const problem = page.getByRole("alert").filter({ hasText: /sign-in service changed/ });
		await problem.waitFor();
		const appGroup = page.getByRole("group", { name: "Issue desk", exact: true });
		assert.equal(await appGroup.getByRole("alert").count(), 1);
		assert.equal(await appGroup.getByRole("button", { name: "Change sign-in" }).isVisible(), true);
		assert.ok(await fits());
		assert.equal(await connectDesk.count(), 0);
		assert.equal(grants, 4);

		await button("Edit connection").click();
		await dialog.getByLabel("Endpoint URL").fill(`${home}/new`);
		await dialog.getByText(/sign-in and tool approvals/i).waitFor();
		assert.ok(await fits());
		await saveChanges.click();
		await dialog.waitFor({ state: "hidden" });
		await page.getByText(`${home}/new`, { exact: true }).waitFor();
		const [replaced] = await server.mcp.listServers();
		assert.notEqual(replaced.id, renamed.id);
		assert.equal(replaced.slug, renamed.slug);
		assert.equal(!!replaced.signedIn, false);
		assert.deepEqual(replaced.agentIds, renamed.agentIds);
	} finally {
		finish.resolve();
		provider.closeAllConnections();
		await new Promise((resolve) => provider.close(resolve));
	}
}
