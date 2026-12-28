import { chatAppCaller } from "../../../test/support/connected-app.js";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { scriptCall, waitFor } from "../../../test/host/fixtures/test-server.js";
import * as applications from "../server/app-access.js";
import * as approvals from "../../approvals/server/approval-extension.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function setup(
	options: {
		sharing?: boolean;
		clientMetadata?: boolean;
		issuers?: string[];
		pause?: "discovery" | "exchange";
		catalog?: boolean;
		duringCall?: () => Promise<"error" | undefined>;
	} = {},
) {
	const calls: string[] = [];
	const authorization: Array<string | undefined> = [];
	const slow = Promise.withResolvers<void>();
	const reading = Promise.withResolvers<void>();
	const cancelled = Promise.withResolvers<void>();
	let base = "";
	let access = "private";
	const provider = createServer(async (req, res) => {
		let body = "";
		for await (const part of req) body += part;
		const path = req.url ?? "/";
		calls.push(path);
		authorization.push(req.headers.authorization);
		const send = (status: number, data?: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(data));
		};
		if (
			(options.pause === "discovery" && path === "/meta?server=issues") ||
			(options.pause === "exchange" && path === "/token")
		) {
			res.once("close", () => cancelled.resolve());
			reading.resolve();
			await slow.promise;
		}
		if (path === "/meta?server=issues") {
			return send(200, {
				resource: `${base}/issues`,
				authorization_servers: (options.issuers ?? ["tenant"]).map((issuer) => `${base}/${issuer}`),
				scopes_supported: ["issues", "all"],
			});
		}
		if (
			path === "/tenant/.well-known/openid-configuration" ||
			path === "/replacement/.well-known/openid-configuration"
		) {
			const replacement = path.startsWith("/replacement/");
			return send(200, {
				issuer: replacement ? `${base}/replacement` : `${base}/tenant`,
				authorization_response_iss_parameter_supported: true,
				client_id_metadata_document_supported: options.clientMetadata,
				authorization_endpoint: replacement ? `${base}/replacement/start` : `${base}/start`,
				token_endpoint: `${base}/token`,
				registration_endpoint: `${base}/clients`,
				code_challenge_methods_supported: ["S256"],
			});
		}
		if (path === "/clients") return send(201, { ...JSON.parse(body), client_id: "test-client" });
		if (path === "/token") {
			return send(200, { token_type: "Bearer", access_token: "owner-grant", scope: "issues:read" });
		}
		if (path === "/slow") await slow.promise;
		else if (path !== "/issues") return send(404);
		const authorized = req.headers.authorization === "Bearer owner-grant";
		if (access !== "public" && (!authorized || access === "write")) {
			const scope = authorized ? 'error="insufficient_scope", scope="issues:write"' : 'scope="issues:read"';
			res.setHeader(
				"WWW-Authenticate",
				`Basic realm="a,b", Bearer resource_metadata="${base}/meta?server=issues", ${scope}`,
			);
			return send(authorized ? 403 : 401, { detail: "private server info" });
		}
		const rpc = JSON.parse(body || "{}");
		if (rpc.method === "tools/call" && (await options.duringCall?.()) === "error")
			return send(200, { jsonrpc: "2.0", id: rpc.id, error: { code: -32000, message: "Issue 42 is closed" } });
		if (rpc.method === "notifications/cancelled") cancelled.resolve();
		if (rpc.id == null) return send(202);
		if (options.catalog) {
			const reply = (result: unknown) => send(200, { jsonrpc: "2.0", id: rpc.id, result });
			if (rpc.method === "initialize")
				return reply({
					protocolVersion: "2025-03-26",
					capabilities: { prompts: {}, resources: {} },
					serverInfo: { name: "Glossary" },
				});
			if (rpc.method === "prompts/list")
				return reply({ prompts: [{ name: "translate", arguments: [{ name: "word", required: true }] }] });
			if (rpc.method === "resources/templates/list")
				return reply({ resourceTemplates: [{ name: "Entry", uriTemplate: "glossary://word/{term}" }] });
			if (rpc.method === "resources/list") return reply({ resources: [{ uri: "glossary://post", name: "post" }] });
			if (rpc.method === "prompts/get")
				return reply({
					messages: [{ role: "user", content: { type: "text", text: `Translate ${rpc.params.arguments.word}` } }],
				});
			if (rpc.method === "resources/read") {
				const uri = rpc.params.uri;
				if (uri.endsWith("slow")) {
					reading.resolve();
					await slow.promise;
				}
				if (uri.endsWith("binary")) return reply({ contents: [{ uri, blob: "AQ==" }] });
				if (uri.endsWith("huge")) return reply({ contents: [{ uri, text: "x".repeat(80_000) }] });
				if (uri.endsWith("invalid")) return send(400, { detail: "confidential diagnostic" });
				return reply({ contents: [{ uri, text: "Mailbox entry." }] });
			}
			return send(200, { jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "Unsupported method" } });
		}
		const result =
			rpc.method === "initialize"
				? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "Demo", version: "1" } }
				: rpc.method === "tools/list"
					? { tools: [{ name: "issues", inputSchema: { type: "object" } }] }
					: { content: [{ type: "text", text: "Issue 42" }] };
		send(200, { jsonrpc: "2.0", id: rpc.id, result });
	});
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const address = provider.address();
	if (!address || typeof address === "string") throw new Error("Expected a local server");
	base = `http://127.0.0.1:${address.port}`;
	const dataDir = await mkdtemp(join(tmpdir(), "tome-sign-in-"));
	const host = await createTomeServer({
		dataDir,
		port: 0,
		useLock: false,
		webDistDir: null,
		...(options.sharing && { devMode: true, phone: { port: 0, origin: "https://share.test", sharing: true } }),
	});
	onTestFinished(async () => {
		slow.resolve();
		await host.close();
		provider.closeAllConnections();
		await new Promise<void>((resolve) => provider.close(() => resolve()));
		await rm(dataDir, { recursive: true, force: true });
	});
	const post = (path: string, data = {}) =>
		fetch(`${host.url}/api/apps${path}`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-tome-token": host.token },
			body: JSON.stringify(data),
		});
	const create = async (extra = {}) => {
		const response = await post("", {
			transport: "http",
			name: "Issues",
			url: `${base}/issues`,
			agentIds: ["agent-tome"],
			...extra,
		});
		expect(response.status).toBe(201);
		return response.json();
	};
	return {
		authorization,
		calls,
		base,
		dataDir,
		slow,
		reading,
		cancelled,
		host,
		post,
		create,
		setAccess(mode: "public" | "private" | "write") {
			access = mode;
		},
	};
}

it.each(["discovery", "exchange"] as const)("cancel sign-in stops pending %s at the provider", async (pause) => {
	const { host, post, create, reading, cancelled, calls, slow, base } = await setup({ pause });
	const app = await create();
	let stopped = false;
	void cancelled.promise.then(() => {
		stopped = true;
	});
	const start = host.mcp.beginSignIn(app.id, `${host.url}/app-sign-in-callback`);
	const pending = (async () => {
		const url = await start;
		const params = new URL(url).searchParams;
		return host.mcp.oauth.finish(
			new URLSearchParams({ state: params.get("state") ?? "", code: "test", iss: `${base}/tenant` }),
		);
	})().catch((error: unknown) => error);
	try {
		await reading.promise;
		expect((await post(`/${app.id}/cancel-sign-in`)).status).toBe(200);
		await vi.waitFor(() => expect(stopped).toBe(true), { timeout: 1500 });
		expect(await pending).toMatchObject({ message: expect.stringMatching(/cancelled/) });
	} finally {
		slow.resolve();
		await pending;
	}
	expect(calls.filter((entry) => entry === "/clients")).toHaveLength(pause === "discovery" ? 0 : 1);
	expect((await host.mcp.listServers())[0]).toMatchObject({ signInRequired: true });
});

async function suggestApp(suggest?: string, project = false) {
	const fixture = await setup({ sharing: true });
	const { host, base } = fixture;
	const faux = fauxProvider({ provider: "suggestion-test", models: [{ id: "test", name: "Test" }] });
	host.auth.models.setProvider(faux.provider);
	await host.db.updateSettings({
		defaultProvider: "suggestion-test",
		defaultModel: "test",
		onboardingCompleted: true,
	});
	const profile = await host.db.createProfile({ name: "Reviewer" });
	const target = project ? await host.db.createProject({ name: "Issue board" }) : profile;
	const chat = await host.runtime.createChannel({ agentId: target.id, profileId: profile.id });
	await host.db.updateChannel(chat.id, { approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([
			scriptCall("app_access", { suggest: suggest ?? `${base}/issues`, reason: "Read release issues." }, "offer"),
		]),
		fauxAssistantMessage("Review finished."),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Connect the issue service." });
	const request = await waitFor(async () => {
		const item = (await host.db.approvals.list({ channelId: chat.id, status: "pending" }))[0];
		return item ?? ((await host.runtime.isChannelRunning(chat.id)) ? undefined : ("stopped" as const));
	});
	if (request === "stopped") throw new Error("The owner was never offered the server.");
	return { ...fixture, profile, chat, request, accept: () => fixture.post(`/requests/${request.id}`) };
}

it("shows the endpoint before contact, adds it only to the chosen profile and resumes with the new tools", async () => {
	const { host, chat, accept, post, setAccess, base, calls, profile, request } = await suggestApp();
	expect(request).toMatchObject({
		toolName: "app_access",
		scope: "app:sign-in",
		args: { suggest: `${base}/issues`, profileId: profile.id },
	});
	expect(calls).toEqual([]);
	expect(await host.mcp.listServers()).toEqual([]);
	await expect(host.runtime.decideApproval(request.id, "allow_once")).rejects.toThrow(/connect/i);
	setAccess("public");
	const responses = await Promise.all([accept(), accept()]);
	expect(responses.some((r) => r.ok)).toBe(true);
	expect(responses.every((r) => r.ok || r.status === 409)).toBe(true);
	const [server] = await host.mcp.listServers();
	expect(server).toMatchObject({
		id: request.args.appId,
		url: `${base}/issues`,
		agentIds: [profile.id],
		status: "connected",
	});
	expect(await host.mcp.listServers()).toHaveLength(1);
	expect((await accept()).ok).toBe(true);
	expect((await post("/requests/missing")).status).toBe(404);
	await host.runtime.decideApproval(request.id, "allow_once");
	await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
	expect(JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages)).toContain(
		`mcp__${server?.slug}__issues`,
	);
	expect((await accept()).status).toBe(409);
});

it("grants a suggested connection to the active project and its profile only", async () => {
	const { host, request, chat, profile, accept } = await suggestApp(undefined, true);
	expect(chat.agentId).not.toBe(profile.id);
	const response = await accept();
	expect(response.ok).toBe(true);
	const app = await response.json();
	expect(app).toMatchObject({ agentIds: [profile.id, chat.agentId], signInRequired: true });
	await host.mcp.removeServer(app.id);
	expect((await host.db.approvals.get(request.id))?.status).toBe("cancelled");
	expect((await accept()).status).toBe(409);
});

it("explains duplicate, ambiguous or incomplete suggestions without issuing a request", async () => {
	const { host, create, base } = await setup();
	const app = await create();
	const faux = fauxProvider({ provider: "suggestions", models: [{ id: "test", name: "Test" }] });
	host.auth.models.setProvider(faux.provider);
	await host.db.updateSettings({ defaultProvider: "suggestions", defaultModel: "test", onboardingCompleted: true });
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	const tool = (name: string, args: Record<string, string>, id: string) =>
		fauxAssistantMessage([scriptCall(name, args, id)]);
	faux.setResponses([
		tool("app_access", { suggest: `${base}/issues`, reason: "Duplicate suggestion." }, "duplicate"),
		tool("app_access", { suggest: "http://untrusted.invalid", reason: "HTTP address." }, "unsupported"),
		tool("app_access", { suggest: "Gmail" }, "no-reason"),
		tool("app_access", { suggest: "GitHub", appId: app.id, reason: "Ambiguous." }, "both"),
		fauxAssistantMessage("No suggestions."),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Check the app address." });
	await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
	const messages = JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages);
	for (const phrase of ["already assigned", "HTTPS MCP address", "Explain why", "Use a saved app ID"])
		expect(messages).toContain(phrase);
	expect(await host.db.approvals.list({ channelId: chat.id })).toHaveLength(0);
});
it("checks the profile tools again if the connection waited for another database writer", async () => {
	const { host, request, chat, calls } = await suggestApp();
	const write = host.db.sqlite.transaction.bind(host.db.sqlite);
	const transaction = vi.spyOn(host.db.sqlite, "transaction").mockImplementationOnce(async (operation) => {
		await host.db.updateAgent(chat.agentId, { enabledTools: [] });
		return write(operation);
	});
	try {
		await expect(host.mcp.addSuggestedApp(request.id)).rejects.toThrow(/no longer|changed/i);
		expect(calls).toEqual([]);
		expect(await host.mcp.listServers()).toEqual([]);
	} finally {
		transaction.mockRestore();
	}
});

it.each(["decline", "share", "remove"])("does not activate a stale app suggestion after %s", async (action) => {
	const { host, chat, calls, request, accept } = await suggestApp();
	if (action === "share") {
		const invite = await fetch(`${host.url}/api/channels/${chat.id}/sharing`, {
			method: "POST",
			headers: { "x-tome-token": host.token },
			body: JSON.stringify({ name: "Reader", role: "viewer" }),
		});
		expect(invite.ok).toBe(true);
	} else if (action === "remove") {
		await host.db.updateAgent(chat.agentId, { enabledTools: [] });
	} else await host.runtime.decideApproval(request.id, "deny");
	expect((await accept()).status).toBe(409);
	expect(await host.mcp.listServers()).toEqual([]);
	expect(calls).toEqual([]);
});

it("opens the workspace and restores other apps while an independent app is offline", async () => {
	const { host, base, dataDir, slow, setAccess } = await setup();
	setAccess("public");
	for (const slug of ["issues", "slow"]) {
		await host.db.createMcpServer({
			slug,
			name: slug,
			transport: "http",
			command: null,
			args: [],
			url: `${base}/${slug}`,
			agentIds: ["agent-tome"],
			envEnc: null,
		});
	}
	await host.close();
	const start = createTomeServer({ dataDir, port: 0, useLock: false, webDistDir: null });
	let ready = false;
	void start.then(() => {
		ready = true;
	});
	try {
		await waitFor(() => ready || undefined, 3000);
		const running = await start;
		expect((await fetch(`${running.url}/api/health`)).status).toBe(200);
		const state = async (slug: string) => (await running.mcp.listServers()).find((app) => app.slug === slug)?.status;
		await waitFor(async () => (await state("issues")) === "connected" || undefined);
		expect(await state("slow")).toBe("connecting");
		slow.resolve();
		await waitFor(async () => (await state("slow")) === "connected" || undefined);
		expect(running.mcp.sources).toHaveLength(2);
	} finally {
		slow.resolve();
		await (await start).close();
	}
});

it("connects public HTTP servers immediately and offers browser access when the server starts requiring it", async () => {
	const { calls, base, host, post, create, setAccess } = await setup();
	const callApp = await chatAppCaller(host);
	setAccess("public");
	const app = await create();
	expect(app).toMatchObject({ status: "connected", browserSignIn: false });
	setAccess("private");
	await expect(callApp(app.id, "issues", {})).rejects.toThrow();
	expect(calls.every((p) => p === "/issues")).toBe(true);
	expect(await host.mcp.listServers()).toMatchObject([{ browserSignIn: true, signInRequired: true, tools: [] }]);
	const signIn = async () => {
		const response = await post(`/${app.id}/sign-in`);
		expect(response.status).toBe(200);
		const url = new URL((await response.json()).url);
		expect(url.pathname).toBe("/start");
		expect(url.searchParams.get("resource")).toBe(`${base}/issues`);
		const callback = new URL(String(url.searchParams.get("redirect_uri")));
		callback.searchParams.set("code", "approval");
		callback.searchParams.set("state", String(url.searchParams.get("state")));
		return { callback, scope: url.searchParams.get("scope") };
	};
	const initial = await signIn();
	expect(initial.scope).toBe("issues:read");
	expect(calls).toContain("/meta?server=issues");
	expect((await fetch(initial.callback)).status).toBe(400);
	expect(calls).not.toContain("/token");
	const accepted = await signIn();
	accepted.callback.searchParams.set("iss", `${base}/tenant`);
	expect((await fetch(accepted.callback)).status).toBe(200);
	expect(await callApp(app.id, "issues", {})).toMatchObject({ text: "Issue 42" });
	setAccess("write");
	await expect(callApp(app.id, "issues", {})).rejects.toThrow();
	const stepUp = await signIn();
	expect(stepUp.scope?.split(" ").sort()).toEqual(["issues:read", "issues:write"]);
	expect((await post(`/${app.id}/sign-out`)).status).toBe(200);
	stepUp.callback.searchParams.set("iss", `${base}/tenant`);
	expect((await fetch(stepUp.callback)).status).toBe(400);
	expect(calls.filter((p) => p === "/token")).toHaveLength(1);
	expect((await signIn()).scope).toBe("issues:read");
	expect(await host.mcp.listServers()).toMatchObject([
		{
			id: app.id,
			slug: app.slug,
			agentIds: app.agentIds,
			status: "disconnected",
			signInRequired: true,
			tools: [],
		},
	]);
	expect(host.mcp.sources).toHaveLength(0);
});

it.each(["connected", "signed out"])(
	"keeps a registered ID with its original sign-in service while %s",
	async (status) => {
		const issuers = ["tenant"];
		const { host, base, post, create, calls } = await setup({ issuers });
		const app = await create();
		const change = (clientId: string) => post(`/${app.id}/authentication`, { method: "browser", clientId });
		expect((await change("original-client")).status).toBe(200);
		const start = () => host.mcp.beginSignIn(app.id, `${host.url}/app-sign-in-callback`);
		const login = new URL(await start());
		expect(login.pathname).toBe("/start");
		const params = new URLSearchParams({
			code: "accepted",
			state: login.searchParams.get("state") ?? "",
			iss: `${base}/tenant`,
		});
		expect(await host.mcp.oauth.finish(params)).toBe(app.id);
		await host.mcp.credentialsChanged(app.id);
		if (status === "signed out") {
			expect((await post(`/${app.id}/sign-out`)).status).toBe(200);
		}
		issuers.unshift("replacement");
		const retained = new URL(await start());
		expect(retained.pathname).toBe("/start");
		expect(retained.searchParams.get("client_id")).toBe("original-client");
		issuers.pop();
		const changed = await post(`/${app.id}/sign-in`);
		expect(changed.status).toBe(409);
		expect(await changed.json()).toEqual({ error: expect.stringMatching(/sign-in service changed/) });
		expect(calls.filter((path) => path === "/token")).toHaveLength(1);
		expect(calls).not.toContain("/clients");
		expect((await change("new-client")).status).toBe(200);
		const next = new URL(await start());
		expect(next.pathname).toBe("/replacement/start");
		expect(next.searchParams.get("client_id")).toBe("new-client");
	},
);

it("allows a saved protected server to switch to a token and back without leaking secrets or recreating its grants", async () => {
	const { host, create, post, calls } = await setup();
	const app = await create();
	expect(app).toMatchObject({ browserSignIn: true, signInRequired: true });
	expect(JSON.stringify(app)).not.toContain("private server info");
	const path = `/${app.id}/authentication`;
	const change = await post(path, { method: "token", bearerToken: "owner-grant" });
	expect(change.status).toBe(200);
	const connected = await change.json();
	expect(connected).toMatchObject({ id: app.id, slug: app.slug, status: "connected", agentIds: app.agentIds });
	expect(JSON.stringify(connected)).not.toContain("owner-grant");
	expect(JSON.stringify(await host.db.listMcpServersRaw())).not.toContain("owner-grant");
	expect((await post(path, { method: "token", bearerToken: "" })).status).toBe(400);
	expect((await post(path, { method: "browser", clientId: "registered" })).status).toBe(200);
	expect(host.mcp.sources).toHaveLength(0);
	const consent = await post(`/${app.id}/sign-in`);
	expect(consent.status).toBe(200);
	const login = new URL((await consent.json()).url);
	expect(login.searchParams.get("client_id")).toBe("registered");
	expect(login.searchParams.get("scope")).toBe("issues:read");
	expect(calls).not.toContain("/clients");
	expect((await post(`/${app.id}/cancel-sign-in`)).status).toBe(200);
});

it("waits for the owner, survives a restart and uses only the newly connected app in this turn", async () => {
	const { host, post, create, base, dataDir, calls } = await setup();
	const hidden = await create({ name: "Personal tracker", agentIds: ["unrelated"] });
	const app = await create();
	const faux = fauxProvider({ provider: "tracker-test", models: [{ id: "test", name: "Test" }] });
	host.auth.models.setProvider(faux.provider);
	await host.db.updateSettings({ defaultProvider: "tracker-test", defaultModel: "test", onboardingCompleted: true });
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	await host.db.updateChannel(chat.id, { approvalMode: "auto_approve" });
	const tool = (name: string, args: Record<string, string>, id: string) =>
		fauxAssistantMessage([scriptCall(name, args, id)]);
	faux.setResponses([
		tool("app_access", {}, "inspect"),
		tool("app_access", { appId: hidden.id, reason: "Check access." }, "wrong"),
		tool("app_access", { appId: app.id, reason: "Read issue 42." }, "request"),
		tool("app_access", {}, "check-connected"),
		tool(`mcp__${app.slug}__issues`, {}, "read"),
		fauxAssistantMessage("Finished."),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Look up the issue assigned to me." });
	const pending = await waitFor(
		async () => (await host.db.approvals.list({ channelId: chat.id, status: "pending" }))[0],
	);
	expect(pending).toMatchObject({
		toolName: "app_access",
		scope: "app:sign-in",
		args: { appId: app.id },
		reason: "Read issue 42.",
	});
	expect(calls.filter((p) => p === "/clients")).toHaveLength(0);
	await expect(host.runtime.decideApproval(pending.id, "allow_always")).rejects.toThrow(/once|specific request/i);
	await expect(host.runtime.decideApproval(pending.id, "allow_once")).rejects.toThrow(/connect/i);
	expect((await host.db.approvals.get(pending.id))?.status).toBe("pending");
	const login = new URL((await (await post(`/${app.id}/sign-in`)).json()).url);
	const callback = new URL(String(login.searchParams.get("redirect_uri")));
	callback.searchParams.set("state", String(login.searchParams.get("state")));
	callback.searchParams.set("iss", `${base}/tenant`);
	callback.searchParams.set("code", "grant");
	expect((await fetch(callback)).status).toBe(200);
	await host.close();
	const next = await createTomeServer({ dataDir, port: 0, useLock: false, webDistDir: null });
	onTestFinished(() => next.close());
	next.auth.models.setProvider(faux.provider);
	await next.mcp.waitForTools([`mcp__${app.slug}__issues`]);
	await next.runtime.decideApproval(pending.id, "allow_once");
	await waitFor(async () => !(await next.runtime.isChannelRunning(chat.id)) || undefined);
	const result = JSON.stringify((await next.runtime.getChannelDetail(chat.id))?.messages);
	expect(result).toContain("Issue 42");
	expect(result).toContain(String.raw`\"connected\":false`);
	expect(result).toContain(String.raw`\"connected\":true`);
	expect(result).not.toContain("Personal tracker");
	expect(result).not.toContain(base);
	expect(result).not.toContain("owner-grant");
	expect(result).not.toContain("verifier");
}, 20000);

it.each(["switch", "revoke", "during", "error", "regrant"] as const)(
	"protects a call from an access change between approval and receipt of the result (%s)",
	async (change) => {
		let calls = 0;
		const { host, setAccess, create } = await setup({
			duringCall: async () => {
				calls++;
				if (change !== "switch" && change !== "revoke") await revoke();
				if (change === "regrant") await host.mcp.updateServer(app.id, { agentIds: ["agent-tome"] });
				return change === "error" ? "error" : undefined;
			},
		});
		setAccess("public");
		const app = await create();
		async function revoke() {
			await host.mcp.updateServer(app.id, { agentIds: ["another"] });
		}
		const faux = fauxProvider({ provider: "access", models: [{ id: "access", name: "Access" }] });
		host.auth.models.setProvider(faux.provider);
		await host.db.updateSettings({ defaultProvider: "access", defaultModel: "access", onboardingCompleted: true });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const invoke = host.mcp.invoke.bind(host.mcp);
		const delay = vi.spyOn(host.mcp, "invoke").mockImplementationOnce(async (...parameters) => {
			if (change === "switch")
				await host.mcp.changeAuthentication(app.id, { method: "token", bearerToken: "different-owner" });
			if (change === "revoke") await revoke();
			return invoke(...parameters);
		});
		let result = "";
		faux.setResponses([
			fauxAssistantMessage([scriptCall(`mcp__${app.slug}__issues`, {}, "inspect")]),
			(ctx) => {
				result = JSON.stringify(ctx.messages.filter((item) => item.role === "toolResult"));
				return fauxAssistantMessage("Done.");
			},
		]);
		try {
			await host.runtime.sendMessage(chat.id, { content: "Check issues." });
			await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
			expect(delay).toHaveBeenCalledTimes(1);
			expect(calls).toBe(change === "switch" || change === "revoke" ? 0 : 1);
			expect(result).not.toContain("Issue 42");
			expect(result).toMatch(/access changed|connection changed/i);
		} finally {
			delay.mockRestore();
		}
	},
);

it("moves a helper out of Needs you while it continues after its app was removed", async () => {
	const { host, setAccess, create } = await setup();
	setAccess("public");
	const app = await create();
	const faux = fauxProvider({ provider: "helper-test", models: [{ id: "helper", name: "Helper" }] });
	host.auth.models.setProvider(faux.provider);
	await host.db.updateSettings({
		defaultProvider: "helper-test",
		defaultModel: "helper",
		askFirst: true,
		onboardingCompleted: true,
	});
	const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const next = Promise.withResolvers<void>();
	let resumed = false;
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("spawn_subagent", { role: "Reader", task: "Check project issues", wait: true }, { id: "child" }),
		]),
		fauxAssistantMessage([scriptCall(`mcp__${app.slug}__issues`, {}, "look")]),
		async () => {
			resumed = true;
			await next.promise;
			return fauxAssistantMessage("No access.");
		},
		fauxAssistantMessage("Unable to check."),
	]);
	try {
		await host.runtime.sendMessage(chat.id, { content: "Ask a reader." });
		const current = async () => (await host.db.listSubagents(chat.id))[0]?.status;
		await expect.poll(current).toBe("waiting_approval");
		await host.mcp.removeServer(app.id);
		await expect.poll(() => resumed).toBe(true);
		await expect.poll(current, { timeout: 1500 }).toBe("running");
	} finally {
		next.resolve();
	}
	await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
});

it.each(["remove", "reassign"] as const)(
	"finishes without granting a pending sign-in after the owner chooses to %s an app",
	async (action) => {
		const { host, create, calls } = await setup();
		const app = await create();
		const faux = fauxProvider({ provider: "consent-test", models: [{ id: "test", name: "Test" }] });
		host.auth.models.setProvider(faux.provider);
		await host.db.updateSettings({
			defaultProvider: "consent-test",
			defaultModel: "test",
			onboardingCompleted: true,
		});
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		faux.setResponses([
			fauxAssistantMessage([
				scriptCall("app_access", { appId: app.id, reason: "Check my assigned issues." }, "refuse"),
			]),
			fauxAssistantMessage("I will work offline."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Please see my assignment." });
		const pending = await waitFor(
			async () => (await host.db.approvals.list({ channelId: chat.id, status: "pending" }))[0],
		);
		if (action === "remove") {
			await host.mcp.removeServer(app.id);
			expect((await host.db.approvals.get(pending.id))?.status).toBe("cancelled");
		} else {
			await host.mcp.updateServer(app.id, { agentIds: ["another"] });
			await expect(host.runtime.decideApproval(pending.id, "allow_once")).rejects.toThrow(/no longer has access/i);
			await host.runtime.decideApproval(pending.id, "deny");
		}
		await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
		const messages = JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages);
		expect(messages).toContain("I will work offline.");
		expect(calls.every((path) => path === "/issues")).toBe(true);
		const agent = await host.db.getAgent("agent-tome");
		if (!agent) throw new Error("Missing agent.");
		expect(await host.runtime.availableTools(agent, false, true)).toContain("app_access");
		expect([...host.mcp.allowedMcpTools(agent, await host.db.listMcpServersRaw()).keys()]).toEqual([]);
		if (action === "remove") return;
		await host.mcp.updateServer(app.id, { agentIds: [agent.id] });
		expect(await host.runtime.availableTools(agent, false, true)).toContain("app_access");
		expect(await host.runtime.availableTools(agent, true, true)).not.toContain("app_access");
		expect(await host.runtime.availableTools(agent, false, false)).not.toContain("app_access");
	},
);

it("uses a configured client metadata document only for supporting servers", async () => {
	const { host, create, calls } = await setup({ clientMetadata: true });
	const { id } = await create();
	const redirect = `${host.url}/app-sign-in-callback`;
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	vi.stubEnv("TOME_MCP_CLIENT_METADATA_URL", "http://invalid.test/client");
	await expect(host.mcp.beginSignIn(id, redirect)).rejects.toThrow("HTTPS location");
	const document = "https://clients.example.test/tome.json";
	vi.stubEnv("TOME_MCP_CLIENT_METADATA_URL", document);
	const consent = new URL(await host.mcp.beginSignIn(id, redirect));
	expect(consent.searchParams.get("client_id")).toBe(document);
	expect(calls).not.toContain("/clients");
});

it("replaces a damaged credential without losing app assignments", async () => {
	const { host, create } = await setup();
	const app = await create();
	await host.db.sqlite.run("UPDATE tome_app_mcp_servers SET env_enc=? WHERE id=?", "unreadable", app.id);
	const result = await host.mcp.changeAuthentication(app.id, { method: "token", bearerToken: "owner-grant" });
	expect(result).toMatchObject({ status: "connected", agentIds: app.agentIds });
	expect((await host.db.getMcpServer(app.id))?.envEnc).not.toMatch(/unreadable|owner-grant/);
});

it.each(["before", "during", "delegated"])(
	"keeps assigned app names private during a change of access (%s)",
	async (timing) => {
		const build = applications.appAccess;
		let share: () => Promise<void>;
		const hook = vi.spyOn(applications, "appAccess").mockImplementation((host) =>
			build({
				...host,
				async resolveToolContext(api) {
					const context = await host.resolveToolContext(api);
					return timing === "delegated" ? { ...context, ctx: { ...context.ctx, startedBy: "a2a" } } : context;
				},
				async availableTools(...args) {
					const tools = await host.availableTools(...args);
					if (timing === "during") await share();
					return tools;
				},
			}),
		);
		onTestFinished(() => {
			hook.mockRestore();
		});
		const { host, create } = await setup({ sharing: true });
		await create({ name: "Confidential contracts" });
		const faux = fauxProvider({ provider: "shared-test", models: [{ id: "test", name: "Test" }] });
		host.auth.models.setProvider(faux.provider);
		await host.db.updateSettings({ defaultProvider: "shared-test", defaultModel: "test", onboardingCompleted: true });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		let invited = false;
		share = async () => {
			const invite = await fetch(`${host.url}/api/channels/${chat.id}/sharing`, {
				method: "POST",
				headers: { "x-tome-token": host.token },
				body: JSON.stringify({ name: "Guest", role: "viewer" }),
			});
			expect(invite.ok).toBe(true);
			invited = true;
		};
		faux.setResponses([
			async () => {
				if (timing !== "during") await share();
				return fauxAssistantMessage([scriptCall("app_access", {}, "list")]);
			},
			fauxAssistantMessage([scriptCall("app_access", { suggest: "GitHub", reason: "Find issues." }, "other")]),
			fauxAssistantMessage("No apps listed."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Which apps are available?" });
		await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
		const messages = JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages);
		expect(invited).toBe(true);
		expect(messages).not.toContain("Confidential contracts");
		expect(messages.match(/private owner chat/g)?.length).toBeGreaterThanOrEqual(2);
	},
);

it.each(["regrant", "expand"])("keeps the original grant while loading private app content (%s)", async (change) => {
	const { host, create, post, reading, slow } = await setup({ catalog: true });
	const app = await create({ bearerToken: "owner-grant" });
	const channel = await host.runtime.createChannel({ agentId: "agent-tome" });
	const profile = await host.db.createProfile({ name: "Other" });
	const load = post(`/${app.id}/context`, { channelId: channel.id, action: "resource", uri: "glossary://slow" });
	try {
		await reading.promise;
		if (change === "regrant") await host.mcp.updateServer(app.id, { agentIds: [profile.id] });
		await host.mcp.updateServer(app.id, { agentIds: [profile.id, "agent-tome"] });
	} finally {
		slow.resolve();
	}
	const result = await load;
	expect(result.status).toBe(change === "regrant" ? 403 : 200);
	expect((await result.text()).includes("Mailbox entry.")).toBe(change === "expand");
});

it("browses resource and prompt servers only on request, without adding them to chat history", async () => {
	const { host, create, post, calls, slow, reading } = await setup({ catalog: true, sharing: true });
	const faux = fauxProvider({ provider: "context-test", models: [{ id: "test", name: "Test" }] });
	host.auth.models.setProvider(faux.provider);
	await host.db.updateSettings({ defaultProvider: "context-test", defaultModel: "test", onboardingCompleted: true });
	const app = await create({ bearerToken: "owner-grant" });
	expect(app).toMatchObject({ tools: [], status: "connected", context: { resources: true, prompts: true } });
	expect(calls).toHaveLength(2);
	const channel = await host.runtime.createChannel({ agentId: "agent-tome" });
	const path = `/${app.id}/context`;
	const run = (data: object) => post(path, { channelId: channel.id, ...data });
	expect(await (await run({ action: "list" })).json()).toMatchObject({
		resources: [{ name: "post" }],
		resourceTemplates: [{ name: "Entry", uriTemplate: "glossary://word/{term}" }],
		prompts: [{ name: "translate" }],
	});
	expect(await (await run({ action: "prompt", name: "translate", arguments: { word: "post" } })).json()).toEqual({
		text: "Translate post",
	});
	const read = (name: string) => run({ action: "resource", uri: `glossary://${name}` });
	expect(await (await read("post")).json()).toEqual({ text: "Mailbox entry." });
	expect((await read("binary")).status).toBe(422);
	expect((await read("huge")).status).toBe(413);
	const error = await read("invalid");
	expect(error.status).toBe(502);
	expect(await error.text()).not.toContain("confidential diagnostic");
	expect((await host.runtime.getChannelDetail(channel.id))?.messages).toHaveLength(0);
	const profile = await host.db.createProfile({ name: "Other" });
	const other = await host.runtime.createChannel({ agentId: profile.id });
	const before = calls.length;
	expect((await post(path, { channelId: other.id, action: "list" })).status).toBe(403);
	expect((await run({ action: "prompt", name: "translate", arguments: { word: 3 } })).status).toBe(400);
	expect(calls).toHaveLength(before);
	const loading = read("slow");
	await reading.promise;
	await host.mcp.updateServer(app.id, { agentIds: [profile.id] });
	slow.resolve();
	expect((await loading).status).toBe(403);
	await host.mcp.updateServer(app.id, { agentIds: ["agent-tome"] });
	const invite = await fetch(`${host.url}/api/channels/${channel.id}/sharing`, {
		method: "POST",
		headers: { "x-tome-token": host.token },
		body: JSON.stringify({ name: "Guest", role: "viewer" }),
	});
	expect(invite.ok).toBe(true);
	expect((await run({ action: "list" })).status).toBe(403);
	await host.mcp.disconnect(app.id);
	expect((await post(path, { channelId: other.id, action: "list" })).status).toBe(409);
});

it.each(["back", "disconnect"])("stops loading when the owner chooses %s", async (choice) => {
	const { host, create, reading, slow, cancelled } = await setup({ catalog: true });
	const app = await create({ bearerToken: "owner-grant" });
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	const controller = new AbortController();
	const response = fetch(`${host.url}/api/apps/${app.id}/context`, {
		method: "POST",
		headers: { "x-tome-token": host.token },
		body: JSON.stringify({ channelId: chat.id, action: "resource", uri: "glossary://slow" }),
		signal: controller.signal,
	});
	await reading.promise;
	if (choice === "back") {
		controller.abort();
		await expect(response).rejects.toMatchObject({ name: "AbortError" });
		await cancelled.promise;
	} else {
		await host.mcp.disconnect(app.id);
		const failure = await response;
		expect(failure.status).toBe(409);
		expect(await failure.text()).not.toContain("Mailbox entry");
	}
	slow.resolve();
	expect((await host.runtime.getChannelDetail(chat.id))?.messages).toHaveLength(0);
});

it("points to the picker without granting any tools on an app that offers only resources", async () => {
	const { host, create } = await setup({ catalog: true });
	const app = await create({ bearerToken: "owner-grant" });
	const faux = fauxProvider({ provider: "resources-only", models: [{ id: "test", name: "Test" }] });
	host.auth.models.setProvider(faux.provider);
	await host.db.updateSettings({ defaultProvider: "resources-only", defaultModel: "test", onboardingCompleted: true });
	const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([scriptCall("app_access", { appId: app.id, reason: "Read a definition." }, "check")]),
		fauxAssistantMessage("Use the picker."),
	]);
	await host.runtime.sendMessage(chat.id, { content: "What can I read?" });
	await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
	const transcript = JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages);
	expect(transcript).toContain("No callable tools");
	expect(transcript).toContain("/context");
	expect(transcript).not.toContain("owner-grant");
});

it("rechecks an app grant when the decision itself waits for the database", async () => {
	const { host, request, chat, accept, setAccess } = await suggestApp();
	setAccess("public");
	expect((await accept()).ok).toBe(true);
	await expect(host.db.approvals.decide(request.id, "allow_once")).rejects.toThrow(/running workspace/);
	const write = host.db.sqlite.transaction.bind(host.db.sqlite);
	const transaction = vi.spyOn(host.db.sqlite, "transaction").mockImplementationOnce(async (operation) => {
		await host.db.updateAgent(chat.agentId, { enabledTools: [] });
		return write(operation);
	});
	try {
		await expect(host.runtime.decideApproval(request.id, "allow_once")).rejects.toThrow(/no longer has access/);
		expect((await host.db.approvals.get(request.id))?.status).toBe("pending");
	} finally {
		transaction.mockRestore();
	}
	await host.runtime.decideApproval(request.id, "deny");
});

it("requires the matching saved decision to resolve a proposed app when the saved arguments are missing", async () => {
	const { host, request, chat, accept, setAccess } = await suggestApp();
	setAccess("public");
	expect((await accept()).ok).toBe(true);
	const original = host.db.approvals.byRunCall.bind(host.db.approvals);
	const stale = vi.spyOn(host.db.approvals, "byRunCall").mockImplementation(async (...keys) => {
		const item = await original(...keys);
		return item?.id === request.id && item.status === "allow_once" ? { ...item, args: {} } : item;
	});
	try {
		await host.runtime.decideApproval(request.id, "allow_once");
		await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
		expect(JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages)).toContain(
			"requires the owner’s approval",
		);
	} finally {
		stale.mockRestore();
	}
});

it("blocks a stale app request if a delegated tool context reaches the owner gate", async () => {
	const build = approvals.approvalExtension;
	const hook = vi.spyOn(approvals, "approvalExtension").mockImplementation((host, extensions) =>
		build(
			{
				...host,
				async resolveToolContext(api) {
					const ctx = await host.resolveToolContext(api);
					return { ...ctx, ctx: { ...ctx.ctx, startedBy: "a2a" } };
				},
			},
			extensions,
		),
	);
	onTestFinished(() => {
		hook.mockRestore();
	});
	const { host, calls } = await setup();
	const faux = fauxProvider({ provider: "stale", models: [{ id: "demo", name: "Demo" }] });
	host.auth.models.setProvider(faux.provider);
	await host.db.updateSettings({ defaultProvider: "stale", defaultModel: "demo", onboardingCompleted: true });
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	faux.setResponses([
		fauxAssistantMessage([scriptCall("app_access", { suggest: "GitHub", reason: "Open an issue." }, "external")]),
		fauxAssistantMessage("Ask an owner."),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Open an issue." });
	await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
	expect(JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages)).toContain(
		"Suggest an app directly",
	);
	expect(await host.db.approvals.list({ channelId: chat.id })).toEqual([]);
	expect(calls).toEqual([]);
});

it.each(["profile", "assignment", "chat"])(
	"does not return private app details after a late change to the %s",
	async (change) => {
		const build = applications.appAccess;
		let guarded = false;
		let withdraw: () => Promise<void>;
		const hook = vi.spyOn(applications, "appAccess").mockImplementation((source) =>
			build({
				...source,
				async availableTools(...args) {
					const tools = await source.availableTools(...args);
					if (change === "profile") await withdraw();
					return tools;
				},
				runtime() {
					const real = source.runtime();
					return {
						...real,
						async openConversation(id, context) {
							if (change === "chat") {
								guarded = true;
								return undefined;
							}
							if (change === "assignment") await withdraw();
							return real.openConversation(id, context);
						},
					};
				},
			}),
		);
		onTestFinished(() => {
			hook.mockRestore();
		});
		const { host, create, setAccess } = await setup();
		setAccess("public");
		const app = await create({ name: "Confidential accounts" });
		const faux = fauxProvider({ provider: "lookup", models: [{ id: "lookup", name: "Lookup" }] });
		host.auth.models.setProvider(faux.provider);
		await host.db.updateSettings({ defaultProvider: "lookup", defaultModel: "lookup", onboardingCompleted: true });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		withdraw = async () => {
			if (change === "profile") await host.db.updateAgent(chat.agentId, { enabledTools: [] });
			else await host.mcp.updateServer(app.id, { agentIds: ["other"] });
			guarded = true;
		};
		faux.setResponses([
			fauxAssistantMessage([scriptCall("app_access", change === "profile" ? {} : { appId: app.id }, "read")]),
			fauxAssistantMessage("No app available."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "List the available tools." });
		await waitFor(async () => !(await host.runtime.isChannelRunning(chat.id)) || undefined);
		const messages = JSON.stringify((await host.runtime.getChannelDetail(chat.id))?.messages);
		expect(guarded).toBe(true);
		expect(messages).not.toContain("Confidential accounts");
		expect(messages).toMatch(/private owner chat|no longer (available|has access)/);
	},
);

it("edits a connection without carrying its login or pending sign-in to the new address", async () => {
	const { host, post, create, base, calls } = await setup();
	const target = await setup();
	const app = await create({ bearerToken: "owner-grant" });
	expect(app.status).toBe("connected");
	const path = `/${app.id}/configuration`;
	const connection = { transport: "http", url: `${base}/issues`, name: "Renamed", agentIds: app.agentIds };
	const edits = { updatedAt: app.updatedAt, connection };
	const requests = calls.length;
	const rename = await post(path, edits);
	expect(rename.status).toBe(200);
	const named = await rename.json();
	expect(named).toMatchObject({
		name: "Renamed",
		id: app.id,
		slug: app.slug,
		usesAccessToken: true,
		status: "connected",
	});
	expect(calls).toHaveLength(requests);
	expect(host.mcp.sources[0]?.name).toBe("Renamed");
	const address = { ...connection, url: `${target.base}/issues` };
	expect((await post(path, { updatedAt: "old", connection: address })).status).toBe(409);
	expect((await post(path, { updatedAt: named.updatedAt, connection: { ...address, agentIds: [] } })).status).toBe(
		409,
	);
	expect(
		(await post(path, { updatedAt: named.updatedAt, connection: { ...address, url: "ftp://incorrect" } })).status,
	).toBe(400);
	expect(target.calls).toHaveLength(0);
	const response = await post(path, { updatedAt: named.updatedAt, connection: address });
	expect(response.status).toBe(200);
	const changed = await response.json();
	expect(changed).toMatchObject({
		url: address.url,
		name: "Renamed",
		slug: app.slug,
		agentIds: app.agentIds,
		signInRequired: true,
	});
	expect(changed.id).not.toBe(app.id);
	expect(await host.db.getMcpServer(app.id)).toBeUndefined();
	expect((await host.db.getMcpServer(changed.id))?.envEnc).toBeNull();
	expect(target.calls).toContain("/issues");
	expect(target.authorization).not.toContain("Bearer owner-grant");
	expect((await post(path, edits)).status).toBe(404);
	const login = new URL((await (await post(`/${changed.id}/sign-in`)).json()).url);
	const callback = new URL(login.searchParams.get("redirect_uri") ?? "");
	callback.searchParams.set("state", login.searchParams.get("state") ?? "");
	callback.searchParams.set("iss", `${target.base}/tenant`);
	callback.searchParams.set("code", "no-longer-valid");
	const replace = await post(`/${changed.id}/configuration`, { updatedAt: changed.updatedAt, connection });
	expect(replace.status).toBe(200);
	expect((await fetch(callback)).ok).toBe(false);
	expect(target.calls).not.toContain("/token");
	expect(await host.mcp.listServers()).toHaveLength(1);
});

it("edits an offline command without launching it or moving its environment to the replacement", async () => {
	const { host, post } = await setup();
	const app = await host.db.createMcpServer({
		name: "Local",
		transport: "stdio",
		command: "old",
		args: ["--run"],
		url: null,
		agentIds: [],
		envEnc: "unreadable",
	});
	const disabled = await host.mcp.updateServer(app.id, { enabled: false });
	const response = await post(`/${app.id}/configuration`, {
		updatedAt: disabled?.updatedAt,
		connection: {
			name: "Updated",
			transport: "stdio",
			command: "new",
			cwd: tmpdir(),
			args: ["--check"],
			agentIds: [],
		},
	});
	expect(response.status).toBe(200);
	const changed = await response.json();
	expect(changed).toMatchObject({
		enabled: false,
		command: "new",
		cwd: tmpdir(),
		args: ["--check"],
		status: "disconnected",
	});
	expect((await host.db.getMcpServer(changed.id))?.envEnc).toBeNull();
	const connection = {
		name: "New label",
		transport: "stdio",
		command: "new",
		cwd: tmpdir(),
		args: ["--check"],
		agentIds: [],
	};
	const rename = await post(`/${changed.id}/configuration`, { updatedAt: changed.updatedAt, connection });
	expect(rename.status).toBe(200);
	const named = await rename.json();
	expect(named).toMatchObject({ id: changed.id, name: "New label" });
	const argumentsOnly = await post(`/${changed.id}/configuration`, {
		updatedAt: named.updatedAt,
		connection: { ...connection, args: ["--inspect"] },
	});
	expect(argumentsOnly.status).toBe(200);
	const replaced = await argumentsOnly.json();
	expect(replaced.id).not.toBe(changed.id);
	expect(replaced).toMatchObject({ enabled: false, args: ["--inspect"] });
});

it("keeps a new app name when a reconnect finishes reading older settings", async () => {
	const { host, create, post } = await setup();
	const app = await create({ bearerToken: "owner-grant" });
	const prior = await host.db.getMcpServer(app.id);
	const loading = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const read = vi.spyOn(host.db, "getMcpServer").mockImplementationOnce(async () => {
		loading.resolve();
		await release.promise;
		return prior;
	});
	const pending = host.mcp.connect(app.id);
	await loading.promise;
	try {
		const rename = await post(`/${app.id}/configuration`, {
			updatedAt: app.updatedAt,
			connection: {
				name: "Fresh",
				transport: "http",
				url: app.url,
				agentIds: app.agentIds,
			},
		});
		expect(rename.status).toBe(200);
	} finally {
		read.mockRestore();
		release.resolve();
		await pending;
	}
	expect(host.mcp.sources[0]?.name).toBe("Fresh");
});

it("rejects a stale settings form even when two saves share the same clock tick", async () => {
	const { host, post } = await setup();
	const connection = {
		name: "Local",
		transport: "stdio" as const,
		command: "old",
		args: ["--run"],
		url: null,
		agentIds: [],
	};
	vi.useFakeTimers({ toFake: ["Date"] });
	try {
		vi.setSystemTime(new Date("2027-01-01T00:00:00.999Z"));
		const app = await host.db.createMcpServer({ ...connection, envEnc: null });
		const disabled = await host.mcp.updateServer(app.id, { enabled: false });
		expect(disabled?.updatedAt).toBe("2027-01-01T00:00:01.000Z");
		vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
		const rename = (name: string) =>
			post(`/${app.id}/configuration`, {
				updatedAt: disabled?.updatedAt,
				connection: { ...connection, name },
			});
		expect((await rename("First")).status).toBe(200);
		expect((await rename("Second")).status).toBe(409);
		expect(await host.db.getMcpServer(app.id)).toMatchObject({ name: "First", enabled: false });
	} finally {
		vi.useRealTimers();
	}
});

it("rejects conflicting app sign-in options as a bad request without saving the connection", async () => {
	const { base, host, post } = await setup();
	for (const credentials of [{ browserSignIn: true, bearerToken: "fixture" }, { gmailCompose: true }]) {
		const response = await post("", { name: "Issues", transport: "http", url: `${base}/issues`, ...credentials });
		expect.soft(response.status).toBe(400);
	}
	expect(await host.mcp.listServers()).toEqual([]);
});
