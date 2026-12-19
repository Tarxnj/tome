import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type TomeServerInstance, createTomeServer } from "../../../src/http/http-server.js";
import { matchesApprovalRule } from "../../approvals/server/policy.js";
import { mcpToolBindings } from "@tome/mcp/client";

let dir: string;
let host: TomeServerInstance;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "tome-routes-"));
	host = await createTomeServer({ port: 0, dataDir: dir, useLock: false, webDistDir: null });
});
afterEach(async () => {
	await host.close();
	await rm(dir, { recursive: true, force: true });
});

function request(path: string, method = "GET", data?: unknown) {
	return fetch(`${host.url}/api/${path}`, {
		method,
		headers: { "x-tome-token": host.token, "content-type": "application/json" },
		body: data === undefined ? null : JSON.stringify(data),
	});
}

it.each(["http", "stdio"] as const)(
	"isolates unreadable %s credentials when opening the workspace",
	async (transport) => {
		const broken = await host.db.createMcpServer({
			name: "Broken",
			slug: "broken",
			...(transport === "stdio"
				? { transport, command: "node", url: null }
				: { transport, command: null, url: "https://example.test/mcp" }),
			args: [],
			envEnc: "invalid-credential-material",
			agentIds: [],
		});
		await host.db.createMcpServer({
			name: "Other",
			slug: "other",
			transport: "http",
			command: null,
			url: "https://another.example.test/mcp",
			args: [],
			envEnc: null,
			agentIds: [],
		});
		expect((await request("bootstrap")).status).toBe(200);
		const apps = await request("apps");
		expect(apps.status).toBe(200);
		const body = await apps.text();
		expect(body).not.toContain("invalid-credential-material");
		expect(JSON.parse(body)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: broken.id,
					status: "error",
					tools: [],
					lastError: expect.stringContaining("credentials"),
				}),
				expect.objectContaining({ slug: "other", status: "disconnected", lastError: null }),
			]),
		);
	},
);

it("searches the public directory on request without installing anything or sending credentials", async () => {
	const original = globalThis.fetch;
	const search = (q: string) => request("apps/search", "POST", { q });
	const url = "https://notes.example.test/mcp";
	const record = (status: string) => ({
		server: {
			name: "org.example/notes",
			description: "Find notes",
			version: "1",
			remotes: [
				{ type: "streamable-http", url },
				{ type: "streamable-http", url: "http://plain.example.test/mcp" },
				{ type: "streamable-http", url: "https://{tenant}.example.test/mcp" },
				{ type: "streamable-http", url: "https://name:secret@notes.example.test/mcp" },
				{ type: "sse", url: "https://example.test/sse" },
			],
		},
		_meta: { "io.modelcontextprotocol.registry/official": { status } },
	});
	const calls: string[] = [];
	vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		if (String(input).startsWith(host.url)) return original(input, init);
		calls.push(String(input));
		expect(init?.headers).toBeUndefined();
		expect(init?.redirect).toBe("error");
		return calls.length === 1
			? Response.json({ servers: [record("deleted"), {}, record("active"), record("active")] })
			: new Response("", { status: 503 });
	});
	try {
		expect((await search(" ")).status).toBe(400);
		expect(await (await search(" notes ")).json()).toEqual([
			{ name: "org.example/notes", description: "Find notes", url },
		]);
		expect(calls).toHaveLength(1);
		const remote = new URL(expectPresent(calls[0]));
		expect(remote.origin).toBe("https://registry.modelcontextprotocol.io");
		expect(remote.searchParams.get("search")).toBe("notes");
		expect((await search("unavailable")).status).toBe(502);
		expect(await host.mcp.listServers()).toEqual([]);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("enforces authenticated access and validates app permissions before saving", async () => {
	const app = await host.db.createMcpServer({
		name: "Notes",
		slug: "notes",
		transport: "http",
		command: null,
		args: [],
		url: "https://example.org/mcp",
		envEnc: null,
		agentIds: [],
	});
	expect((await fetch(`${host.url}/api/apps`)).status).toBe(401);
	const path = `apps/${app.id}`;
	expect((await request(path, "PATCH", { enabled: "false" })).status).toBe(400);
	expect((await request(path, "PATCH", { agentIds: [false] })).status).toBe(400);
	expect(await (await request("apps")).json()).toMatchObject([{ enabled: true, agentIds: [] }]);
	const disabled = await request(path, "PATCH", { enabled: false, agentIds: ["default"] });
	expect(await disabled.json()).toMatchObject({ enabled: false, agentIds: ["default"], status: "disconnected" });
	expect(await (await request(path, "DELETE")).json()).toEqual({ ok: true });
	expect((await request(path, "PATCH", { enabled: false })).status).toBe(404);
	expect((await request(path, "DELETE")).status).toBe(404);
	expect(await (await request("apps")).json()).toEqual([]);
});

it("returns a JSON-RPC parse error for an unreadable peer message and rejects missing peers", async () => {
	const bad = await fetch(`${host.url}/api/a2a`, {
		method: "POST",
		headers: { "x-tome-token": host.token, "content-type": "application/json" },
		body: "{",
	});
	expect(await bad.json()).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32700 } });
	expect(await (await request("a2a/peers")).json()).toEqual([]);
	const path = "a2a/peers/absent";
	expect((await request(path, "PATCH", { enabled: false })).status).toBe(404);
	expect((await request(path, "DELETE")).status).toBe(404);
	expect((await request(`${path}/refresh`, "POST")).status).toBe(404);
});

it("reports a separate result for each agent request and leaves the workspace unchanged on invalid tasks", async () => {
	const rpc = (body: unknown) => request("a2a", "POST", body).then((r) => r.json());
	expect(await rpc([])).toMatchObject({ id: null, error: { code: -32600 } });
	const call = (id: number, method: string, params = {}) => ({ jsonrpc: "2.0", id, method, params });
	const batch = await rpc([
		null,
		call(1, "agents/list"),
		call(2, "tasks/get"),
		call(3, "tasks/cancel"),
		call(4, "message/send"),
		call(5, "tasks/send", { message: { text: "Check" }, metadata: { hopDepth: 3 } }),
		call(6, "tasks/send", { prompt: "Check", agentId: "Unavailable" }),
		call(7, "unknown"),
		call(8, "tasks/cancel", { id: "missing" }),
	]);
	expect(batch).toMatchObject([
		{ id: null, error: { code: -32600 } },
		{ id: 1, result: { agents: [{ id: "agent-tome" }] } },
		{ id: 2, error: { code: -32602 } },
		{ id: 3, error: { code: -32602 } },
		{ id: 4, error: { code: -32602 } },
		{ id: 5, error: { code: -32000 } },
		{ id: 6, error: { code: -32001 } },
		{ id: 7, error: { code: -32601 } },
		{ id: 8, error: { code: -32001 } },
	]);
	expect(await host.runtime.listChannels()).toEqual([]);
});

it("manages a project and its conversations without deleting tome", async () => {
	const agent = await request("projects", "POST", {
		name: "File helper",
		base: "agent-tome",
		directory: join(host.db.workspacesDir, "helper"),
	});
	expect(agent.status).toBe(201);
	const { id } = await agent.json();
	const created = await request("channels", "POST", { agentId: id });
	expect(created.status).toBe(201);
	const { channel } = await created.json();
	const path = `channels/${channel.id}`;
	expect((await request(`${path}/messages`, "POST", { content: " " })).status).toBe(400);
	expect(await (await request(`channels?agentId=${id}`)).json()).toMatchObject([{ id: channel.id }]);
	expect((await request(path, "DELETE")).status).toBe(200);
	expect((await request(path, "DELETE")).status).toBe(404);
	expect(await (await request(`channels?agentId=${id}`)).json()).toEqual([]);
	expect((await request(`agents/${id}`, "DELETE")).status).toBe(200);
	expect((await request(`agents/${id}`, "DELETE")).status).toBe(404);
	expect((await request("agents/agent-tome", "DELETE")).status).toBe(400);
	expect((await request("agents/agent-tome")).status).toBe(200);
});

async function reopen() {
	await host.close();
	host = await createTomeServer({ port: 0, dataDir: dir, useLock: false, webDistDir: null });
}

async function migrateApprovalRules() {
	for (const table of ["tome_app_approval_rules", "tome_app_approvals"]) {
		await host.db.sqlite.exec(`ALTER TABLE ${table} DROP COLUMN legacy_mcp`);
	}
	await reopen();
	const rules = await host.db.listApprovalRules();
	return (id: string) => expectPresent(rules.find((r) => r.id === id));
}

it("retains a remote block scoped to a long tool name across shortening", async () => {
	const prefix = "mcp__issues__";
	const name = "a".repeat(65 - prefix.length);
	const original = prefix + name;
	const [binding] = await mcpToolBindings(prefix, [{ name, inputSchema: { type: "object" } }]);
	const current = expectPresent(binding).name;
	const scope = (tool: string, hash = "hash") => `remote:studio:${tool}:sha256:${hash}`;
	const rule = { agentId: "*", toolName: "*", decision: "deny" } as const;
	const blocked = await host.db.createApprovalRule({ ...rule, scopePattern: scope(original) });
	const partial = await host.db.createApprovalRule({
		...rule,
		scopePattern: `remote:studio:${original.slice(0, 60)}*`,
	});
	const stable = await host.db.createApprovalRule({ ...rule, scopePattern: scope(original.slice(0, -1)) });
	const oldRule = await migrateApprovalRules();
	const saved = oldRule(blocked.id);
	expect(matchesApprovalRule(saved, "agent-tome", current, scope(current), original)).toBe(true);
	expect(matchesApprovalRule(saved, "agent-tome", current, scope(current, "changed"), original)).toBe(false);
	expect(matchesApprovalRule(oldRule(partial.id), "agent-tome", current, scope(current), original)).toBe(true);
	expect(oldRule(stable.id).legacyMcp).toBeUndefined();
});

it("protects saved decisions when two connected tools used to share an alias", async () => {
	const alias = "mcp__issues__read_issue";
	const dotted = "mcp__issues__read_x2e_issue";
	const base = { agentId: "*", scopePattern: "*" };
	const allow = await host.db.createApprovalRule({ ...base, toolName: alias, decision: "allow" });
	const deny = await host.db.createApprovalRule({ ...base, toolName: alias, decision: "deny" });
	const scope = (tool: string, machine = "studio") => `remote:${machine}:${tool}:sha256:hash`;
	const remote = await host.db.createApprovalRule({
		...base,
		toolName: alias,
		decision: "deny",
		scopeMatch: "exact",
		scopePattern: scope(alias),
	});
	const narrow = await host.db.createApprovalRule({
		...base,
		toolName: "*",
		decision: "allow",
		scopeMatch: "exact",
		scopePattern: scope(alias),
	});
	const stable = await host.db.createApprovalRule({ ...base, toolName: "mcp__issues__find", decision: "allow" });
	const input = {
		runId: "work",
		channelId: "chat",
		agentId: "agent-tome",
		toolName: alias,
		args: {},
		argsHash: "hash",
		scope: "mcp__issues",
		reason: "test",
	};
	const { approval } = await host.db.upsertPendingApproval({ ...input, toolCallId: "1" });
	await host.db.decideApproval(approval.id, "allow_conversation");
	await host.db.upsertPendingApproval({ ...input, toolCallId: "2" });
	const oldRule = await migrateApprovalRules();
	expect(oldRule(allow.id).decision).toBe("ask");
	expect(oldRule(stable.id).decision).toBe("allow");
	expect(matchesApprovalRule(oldRule(remote.id), input.agentId, dotted, scope(dotted), alias)).toBe(true);
	expect(matchesApprovalRule(oldRule(remote.id), input.agentId, dotted, scope(dotted, "other"), alias)).toBe(false);
	expect(oldRule(narrow.id).decision).toBe("ask");
	for (const tool of [alias, dotted]) {
		expect(matchesApprovalRule(oldRule(deny.id), input.agentId, tool, input.scope, alias)).toBe(true);
	}
	expect(await host.db.hasConversationAllowance(input.channelId, input.agentId, alias, input.scope)).toBe(false);
	expect((await host.db.getApprovalByRunCall(input.runId, "2"))?.status).toBe("cancelled");
	const fresh = await host.db.createApprovalRule({ ...base, toolName: alias, decision: "allow" });
	await reopen();
	const saved = expectPresent((await host.db.listApprovalRules()).find((r) => r.id === fresh.id));
	expect(saved.decision).toBe("allow");
	expect(matchesApprovalRule(saved, input.agentId, dotted, input.scope, alias)).toBe(false);
	expect(matchesApprovalRule(saved, input.agentId, alias, input.scope, alias)).toBe(true);
});

it("creates and removes a standing tool decision and protects formula-like audit subjects on CSV export", async () => {
	const entry = { agentId: "*", toolName: "mcp__notes__read", scopePattern: "*", decision: "ask" };
	const added = await request("approval-rules", "POST", entry);
	expect(added.status).toBe(201);
	const rule = await added.json();
	expect(await (await request("approval-rules")).json()).toContainEqual(
		expect.objectContaining({ ...entry, id: rule.id }),
	);
	expect((await request(`approval-rules/${rule.id}`, "DELETE")).status).toBe(200);
	expect((await request(`approval-rules/${rule.id}`, "DELETE")).status).toBe(404);
	const subject = '=SUM(1,2) "quoted"';
	await host.db.recordAudit({
		agentId: null,
		agentName: null,
		channelId: null,
		startedBy: "system",
		action: "Notes",
		toolName: entry.toolName,
		subject,
		outcome: "allowed",
		decision: "allow",
	});
	expect(await (await request("audit?limit=1")).json()).toMatchObject([{ subject }]);
	const csv = await request("audit/export.csv");
	expect(csv.headers.get("content-type")).toContain("text/csv");
	expect(await csv.text()).toContain(`"'=SUM(1,2) ""quoted"""`);
});

it("keeps the discovery error on disconnect and lets tools recover even if a listener fails", async () => {
	const { id } = await host.db.createMcpServer({
		name: "Calendar",
		slug: "calendar",
		transport: "http",
		command: null,
		url: "https://calendar.example.test/mcp",
		args: [],
		envEnc: null,
		agentIds: [],
	});
	let offline = true;
	const remote = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
		const { id, method } = JSON.parse(String(init?.body));
		if (method === "notifications/initialized") return new Response(null, { status: 202 });
		if (method === "initialize")
			return Response.json({
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: "2025-03-26",
					capabilities: { tools: {} },
					serverInfo: { name: "Calendar", version: "1" },
				},
			});
		if (offline)
			return Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: "Calendar unavailable" } });
		return Response.json({
			jsonrpc: "2.0",
			id,
			result: { tools: [{ name: "today", inputSchema: { type: "object" } }] },
		});
	});
	const warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		await host.mcp.connect(id);
		expect(await host.mcp.listServers()).toMatchObject([
			{ status: "error", lastError: "Calendar unavailable", tools: [] },
		]);
		offline = false;
		host.mcp.setOnToolsChanged(() => {
			throw new Error("sensitive details");
		});
		await host.mcp.connect(id);
		expect(await host.mcp.listServers()).toMatchObject([
			{ status: "connected", lastError: null, tools: [{ name: "today" }] },
		]);
		expect(warnings).toHaveBeenCalledWith("Could not notify the workspace about changed tools.");
		expect(JSON.stringify(warnings.mock.calls)).not.toContain("sensitive details");
	} finally {
		remote.mockRestore();
		warnings.mockRestore();
	}
});

it.each([
	{ transport: "stdio", command: " ", url: null },
	{ transport: "http", url: " ", command: null },
	{ transport: "http", url: "file:///tmp", command: null },
	{ transport: "http", url: "bad address", command: null },
	{ transport: "http", url: "https://example.test", command: "node" },
	{ transport: "stdio", command: "node", url: "https://example.test" },
])("rejects inconsistent $transport endpoints before persistence", async (endpoint) => {
	const response = await request("apps", "POST", { name: "Invalid endpoint", ...endpoint });
	expect(response.status).toBe(400);
	expect(await host.db.listMcpServersRaw()).toEqual([]);
});

it("refuses missing, mismatched or insecure sign-in metadata before registering a client", async () => {
	const resource = "https://issues.example/mcp";
	const redirect = "http://127.0.0.1:4000/callback";
	const app = await host.mcp.addServer({
		name: "Issues",
		transport: "http",
		url: resource,
		command: null,
		env: {},
		args: [],
		agentIds: [],
		browserSignIn: true,
	});
	const requestSignIn = () => host.mcp.oauth.begin(app.id, redirect);
	const issuer = "https://accounts.example";
	const metadata = { resource, authorization_servers: [issuer] };
	const server = {
		issuer,
		authorization_endpoint: `${issuer}/authorize`,
		token_endpoint: `${issuer}/token`,
	};
	const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
		throw new Error("Unexpected request");
	});
	try {
		await expect(host.mcp.oauth.begin("missing", redirect)).rejects.toThrow("Enable this MCP app");
		fetcher
			.mockResolvedValueOnce(new Response(null, { status: 404 }))
			.mockResolvedValueOnce(new Response(null, { status: 404 }));
		await expect(requestSignIn()).rejects.toThrow("does not advertise MCP");
		expect(fetcher).toHaveBeenCalledTimes(2);
		fetcher.mockResolvedValueOnce(Response.json({ ...metadata, resource: `${resource}-other` }));
		await expect(requestSignIn()).rejects.toThrow("different MCP resource");
		fetcher.mockResolvedValueOnce(Response.json({ ...metadata, authorization_servers: ["http://accounts.example"] }));
		await expect(requestSignIn()).rejects.toThrow("requires HTTPS");
		fetcher
			.mockResolvedValueOnce(Response.json(metadata))
			.mockResolvedValueOnce(Response.json({ ...server, code_challenge_methods_supported: ["plain"] }));
		await expect(requestSignIn()).rejects.toThrow("compatible browser sign-in");
		fetcher.mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(Response.json(server));
		await expect(requestSignIn()).rejects.toThrow("registered client");
		fetcher
			.mockResolvedValueOnce(Response.json(metadata))
			.mockResolvedValueOnce(Response.json({ ...server, registration_endpoint: `${issuer}/register` }))
			.mockResolvedValueOnce(
				Response.json(
					{ client_id: "desktop", token_endpoint_auth_method: "client_secret_post", redirect_uris: [redirect] },
					{ status: 201 },
				),
			);
		await expect(requestSignIn()).rejects.toThrow("public desktop client");
	} finally {
		fetcher.mockRestore();
	}
});

it("uses the configured client only for the expected authorization and token endpoints", async () => {
	const resource = "https://api.githubcopilot.com/mcp/";
	const issuer = "https://github.com/login/oauth";
	const app = await host.mcp.addServer({
		name: "Repository tools",
		transport: "http",
		url: resource,
		command: null,
		env: {},
		args: [],
		agentIds: [],
		browserSignIn: true,
	});
	const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
		throw new Error("Unexpected request");
	});
	const begin = (tokenEndpoint = `${issuer}/access_token`) => {
		fetcher
			.mockResolvedValueOnce(Response.json({ resource, authorization_servers: [issuer] }))
			.mockResolvedValueOnce(
				Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: tokenEndpoint }),
			);
		return host.mcp.oauth.begin(app.id, "http://127.0.0.1:4000/callback");
	};
	try {
		vi.stubEnv("TOME_GITHUB_CLIENT_ID", "");
		await expect(begin()).rejects.toThrow("TOME_GITHUB_CLIENT_ID");
		vi.stubEnv("TOME_GITHUB_CLIENT_ID", "local-client");
		vi.stubEnv("TOME_GITHUB_CLIENT_SECRET", "local-secret");
		await expect(begin("https://unrelated.example/token")).rejects.toThrow("metadata changed");
		const url = new URL(await begin());
		expect(url.searchParams.get("client_id")).toBe("local-client");
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
		expect(url.href).not.toContain("local-secret");
	} finally {
		vi.unstubAllEnvs();
		fetcher.mockRestore();
	}
});
