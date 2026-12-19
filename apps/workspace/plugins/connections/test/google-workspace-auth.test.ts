import { expectPresent } from "../../../../../test/expect-present.ts";
import { scriptCall } from "../../../test/host/fixtures/test-server.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_PRESETS, GMAIL_COMPOSE_SCOPE, GOOGLE_CONFIRMATION_SCOPE } from "@tome/shared";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { OAuth2Client, type Credentials, type GetTokenOptions } from "google-auth-library";
import { expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

const oauth: {
	getToken(options: GetTokenOptions): Promise<{ tokens: Credentials }>;
	refreshAccessToken(): Promise<{ credentials: Credentials }>;
} = OAuth2Client.prototype;

it("authorizes one Google app, refreshes once, and reports the actual discovery result", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-workspace-auth-"));
	const google = expectPresent(APP_PRESETS.find((p) => p.name === "Gmail"));
	const redirect = "/google-workspace-callback";
	vi.stubEnv("TOME_GOOGLE_CLIENT_ID", "workspace-test.apps.googleusercontent.com");
	const exchange = vi.spyOn(oauth, "getToken").mockResolvedValue({
		tokens: { access_token: "old-access", refresh_token: "fixture-refresh", expiry_date: Date.now() - 1000 },
	});
	const refresh = vi.spyOn(oauth, "refreshAccessToken").mockResolvedValue({
		credentials: { access_token: "fresh-access", expiry_date: Date.now() + 3_600_000 },
	});
	const original = globalThis.fetch;
	let discoveryAvailable = false;
	const requests: { method: string; auth: string | null; redirect: RequestRedirect | undefined }[] = [];
	vi.stubGlobal("fetch", async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
		if (String(url) !== google.url) return original(url, init);
		const rpc = JSON.parse(String(init?.body));
		requests.push({
			method: rpc.method,
			auth: new Headers(init?.headers).get("authorization"),
			redirect: init?.redirect,
		});
		if (rpc.id === undefined) return new Response(null, { status: 202 });
		if (!discoveryAvailable) return new Response(null, { status: 503 });
		const result =
			rpc.method === "server/discover"
				? { _meta: { "io.modelcontextprotocol/serverInfo": { name: "Mail" } } }
				: { tools: [{ name: "list_mail", description: "Read messages", inputSchema: { type: "object" } }] };
		return Response.json({ jsonrpc: "2.0", id: rpc.id, result });
	});
	const options = { port: 0, dataDir: dir, useLock: false, webDistDir: null };
	let server: Awaited<ReturnType<typeof createTomeServer>> | undefined;
	try {
		server = await createTomeServer(options);
		const app = await server.mcp.addServer({
			name: google.name,
			transport: "http",
			url: google.url,
			args: [],
			command: null,
			env: {},
			agentIds: ["agent-tome"],
		});
		expect(app).toMatchObject({ googleSignIn: true, status: "disconnected", lastError: null });
		expect(requests).toHaveLength(0);
		const live = server;
		const begin = async () => {
			const response = await original(`${live.url}/api/apps/${app.id}/google-sign-in`, {
				method: "POST",
				headers: { "x-tome-token": live.token },
			});
			expect(response.status).toBe(200);
			return new URL((await response.json()).url);
		};
		const finish = (url: URL) =>
			original(`${live.url + redirect}?code=fixture&state=${url.searchParams.get("state")}`);
		const old = await begin();
		const current = await begin();
		expect(current.searchParams.get("scope")).toBe(google.googleScope);
		expect(current.searchParams.get("code_challenge_method")).toBe("S256");
		expect(current.searchParams.get("redirect_uri")).toBe(live.url + redirect);
		expect((await finish(old)).status).toBe(400);
		const partial = await (await finish(current)).text();
		expect(partial).toContain("retry tool discovery");
		expect(partial).toContain("One more step");
		expect(partial).not.toContain("Sign-in complete");
		expect(exchange).toHaveBeenCalledOnce();
		expect((await finish(current)).status).toBe(400);
		expect(refresh).toHaveBeenCalledOnce();
		const stored = expectPresent((await live.db.listMcpServersRaw())[0]);
		expect(stored.envEnc).toBeTruthy();
		expect(stored.envEnc).not.toMatch(/fresh-access|fixture-refresh/);
		discoveryAvailable = true;
		await live.mcp.connect(app.id);
		expect((await live.mcp.listServers())[0]).toMatchObject({ status: "connected", tools: [{ name: "list_mail" }] });
		expect(requests.every((r) => r.auth === "Bearer fresh-access" && r.redirect === "error")).toBe(true);
		await live.close();
		server = await createTomeServer(options);
		expect((await server.mcp.listServers())[0]?.status).toBe("connected");
		expect(await Promise.all([server.mcp.google.token(app.id), server.mcp.google.token(app.id)])).toEqual([
			"fresh-access",
			"fresh-access",
		]);
		expect(refresh).toHaveBeenCalledOnce();
		const slow = new URL(await server.mcp.google.begin(app.id, server.url + redirect));
		const googleAuth = server.mcp.google;
		exchange.mockImplementationOnce(async () => {
			googleAuth.cancel(app.id);
			return { tokens: { access_token: "abandoned" } };
		});
		await expect(googleAuth.finish(expectPresent(slow.searchParams.get("state")), "fixture")).rejects.toThrow(
			/cancelled|expired/,
		);
		expect(await googleAuth.token(app.id)).toBe("fresh-access");
		const pending = new URL(await server.mcp.google.begin(app.id, server.url + redirect));
		await server.mcp.updateServer(app.id, { enabled: false });
		await server.mcp.updateServer(app.id, { enabled: true });
		await expect(
			server.mcp.google.finish(expectPresent(pending.searchParams.get("state")), "fixture"),
		).rejects.toThrow(/cancelled|expired/);
	} finally {
		await server?.close();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
});

it("reads mail, saves a draft and requires the user's exact decision before Gmail sends", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-mail-"));
	const gmail = expectPresent(APP_PRESETS.find((p) => p.name === "Gmail"));
	const original = globalThis.fetch;
	vi.stubEnv("TOME_GOOGLE_CLIENT_ID", "test.apps.googleusercontent.com");
	const exchange = vi.spyOn(oauth, "getToken").mockResolvedValue({
		tokens: { access_token: "mail-test", expiry_date: Date.now() + 3600000 },
	});
	const delivered: string[] = [];
	const decisions: string[] = [];
	const calls: string[] = [];
	const drafts: string[] = [];
	const pending = new Map<string, string>();
	let next = 0;
	vi.stubGlobal("fetch", async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
		if (String(url) !== gmail.url) return original(url, init);
		const rpc = JSON.parse(String(init?.body));
		expect(new Headers(init?.headers).get("mcp-protocol-version")).toBe("2026-07-28");
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer mail-test");
		const respond = (result: unknown) => Response.json({ jsonrpc: "2.0", id: rpc.id, result });
		const complete = (text: string, isError = false) =>
			respond({ resultType: "complete", content: [{ type: "text", text }], isError });
		if (rpc.method === "server/discover")
			return respond({ _meta: { "io.modelcontextprotocol/serverInfo": { name: "Gmail" } } });
		expect(rpc.params._meta["io.modelcontextprotocol/clientCapabilities"].elicitation.form).toEqual({});
		if (rpc.method === "tools/list") {
			const names = rpc.params.cursor
				? ["send_message", "reply", "forward", "trash_message"]
				: ["get_thread", "create_draft", "update_draft"];
			return respond({
				tools: names.map((name) => ({
					name,
					inputSchema: {
						type: "object",
						properties:
							name === "get_thread"
								? { threadId: { type: "string" } }
								: {
										draftId: { type: "string" },
										subject: { type: "string" },
										to: { type: "array", items: { type: "string" } },
										body: { type: "string" },
									},
					},
					annotations: { readOnlyHint: name === "get_thread" },
				})),
				...(rpc.params.cursor ? {} : { nextCursor: "mail-page-two" }),
			});
		}
		expect(rpc.method).toBe("tools/call");
		const { name, arguments: args, requestState, inputResponses } = rpc.params;
		calls.push(name);
		if (name === "get_thread") {
			expect(args).toEqual({ threadId: "thread-1" });
			return complete("Pilot is ready.");
		}
		if (name === "create_draft") {
			expect(args.to).toEqual(["pilot@example.test"]);
			drafts.push(args.subject);
			return complete(JSON.stringify({ id: "draft-1" }));
		}
		expect(name).toBe("send_message");
		const subject = args.draftId === "draft-1" ? drafts[0] : args.subject;
		if (!inputResponses) {
			const state = `opaque-${++next}`;
			pending.set(state, JSON.stringify(args));
			return respond({
				resultType: "input_required",
				requestState: state,
				inputRequests: {
					approval_choice: {
						method: "elicitation/create",
						params: {
							mode: "form",
							message: `Send ${subject} to pilot@example.test?`,
							requestedSchema: {
								type: "object",
								required: ["approval_choice"],
								properties: {
									approval_choice: {
										title: "Review the message",
										type: "string",
										enum: ["ALLOW_ONCE", "DENY_ONCE"],
									},
								},
							},
						},
					},
				},
			});
		}
		expect(pending.get(requestState)).toBe(JSON.stringify(args));
		pending.delete(requestState);
		const decision = inputResponses.approval_choice;
		decisions.push(decision.action);
		if (decision.action === "decline") return complete("Declined by user.", true);
		expect(decision).toEqual({ action: "accept", content: { approval_choice: "ALLOW_ONCE" } });
		delivered.push(subject);
		return complete("Sent.");
	});
	const options = { port: 0, dataDir: dir, useLock: false, webDistDir: null };
	let live: Awaited<ReturnType<typeof createTomeServer>> | undefined;
	try {
		live = await createTomeServer(options);
		let host = live;
		const create = (gmailCompose = false) =>
			host.mcp.addServer({
				name: "Gmail",
				url: gmail.url,
				transport: "http",
				command: null,
				args: [],
				env: {},
				agentIds: ["agent-tome"],
				gmailCompose,
			});
		async function signIn(id: string) {
			const auth = new URL(await host.mcp.google.begin(id, `${host.url}/google-workspace-callback`));
			await host.mcp.google.finish(expectPresent(auth.searchParams.get("state")), "fixture");
			await host.mcp.connect(id);
			return auth.searchParams.get("scope");
		}
		const readonly = await create();
		expect(await signIn(readonly.id)).toBe(gmail.googleScope);
		expect(
			(await host.mcp.listServers()).find((app) => app.id === readonly.id)?.tools.map((tool) => tool.name),
		).toEqual(["get_thread"]);
		await expect(host.mcp.callTool(readonly.id, "send_message", {})).rejects.toThrow(/grant/);
		const writable = await create(true);
		exchange.mockResolvedValueOnce({
			tokens: { access_token: "partial-grant", scope: gmail.googleScope },
		});
		await expect(signIn(writable.id)).rejects.toThrow(/did not grant the selected access/);
		expect(await signIn(writable.id)).toBe(`${gmail.googleScope} ${GMAIL_COMPOSE_SCOPE}`);
		expect((await host.mcp.listServers()).find((app) => app.id === writable.id)).toMatchObject({
			gmailCompose: true,
			tools: ["get_thread", "create_draft", "update_draft", "send_message", "reply"].map((name) => ({ name })),
		});
		const faux = fauxProvider({ provider: "mail-fixture", models: [{ id: "local", name: "Test" }] });
		host.auth.models.setProvider(faux.provider);
		await host.db.updateSettings({
			defaultProvider: "mail-fixture",
			defaultModel: "local",
			onboardingCompleted: true,
		});
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		await host.db.updateChannel(chat.id, { approvalMode: "auto_approve" });
		const tool = (name: string, args: Record<string, string | string[]>, id: string) =>
			fauxAssistantMessage([scriptCall(`mcp__${writable.slug}__${name}`, args, id)]);
		const message = { to: ["pilot@example.test"], subject: "Pilot", body: "The pilot is ready." };
		faux.setResponses([
			tool("get_thread", { threadId: "thread-1" }, "read"),
			tool("create_draft", message, "draft"),
			tool("send_message", { draftId: "draft-1" }, "first-send"),
			fauxAssistantMessage("Done."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Read the pilot thread, save a draft and send it." });
		const approval = async () =>
			vi.waitFor(
				async () => {
					const req = (await host.db.listApprovals({ channelId: chat.id, status: "pending" }))[0];
					if (!req) throw new Error("Waiting for Google approval");
					return req;
				},
				{ timeout: 10000 },
			);
		const first = await approval();
		expect(first).toMatchObject({
			scope: GOOGLE_CONFIRMATION_SCOPE,
			reason: expect.stringContaining("Send Pilot to pilot@example.test?"),
		});
		expect(drafts).toEqual(["Pilot"]);
		expect(delivered).toEqual([]);
		await expect(host.runtime.decideApproval(first.id, "allow_always")).rejects.toThrow(/specific request/);
		expect((await host.db.getApproval(first.id))?.status).toBe("pending");
		await host.close();
		host = live = await createTomeServer(options);
		host.auth.models.setProvider(faux.provider);
		await host.runtime.decideApproval(first.id, "allow_once");
		await vi.waitFor(
			async () => {
				expect(delivered).toEqual(["Pilot"]);
				expect(await host.runtime.isChannelRunning(chat.id)).toBe(false);
			},
			{ timeout: 10000 },
		);
		faux.setResponses([
			tool("send_message", { ...message, subject: "Second" }, "second-send"),
			fauxAssistantMessage("Declined."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Propose another email." });
		const second = await approval();
		await host.runtime.decideApproval(second.id, "deny");
		await vi.waitFor(() => expect(decisions).toEqual(["accept", "decline"]), { timeout: 10000 });
		expect(delivered).toEqual(["Pilot"]);
		expect(calls).toEqual([
			"get_thread",
			"create_draft",
			"send_message",
			"send_message",
			"send_message",
			"send_message",
		]);
		expect(exchange).toHaveBeenCalledTimes(3);
	} finally {
		await live?.close();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
}, 30000);
