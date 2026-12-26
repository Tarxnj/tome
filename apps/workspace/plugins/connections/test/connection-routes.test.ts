import { chatAppCaller } from "../../../test/support/connected-app.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type TomeServerInstance, createTomeServer } from "../../../src/http/http-server.js";
import { matchesApprovalRule } from "../../approvals/server/policy.js";
import { mcpToolBindings } from "@tome/mcp/client";

vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "93.184.216.34", family: 4 }] }));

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
	const unavailable = new Response("try later", { status: 503 });
	vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		if (String(input).startsWith(host.url)) return original(input, init);
		calls.push(String(input));
		expect(init?.headers).toBeUndefined();
		expect(init?.redirect).toBe("error");
		return calls.length === 1
			? Response.json({ servers: [record("deleted"), {}, record("active"), record("active")] })
			: unavailable;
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
		expect(unavailable.bodyUsed).toBe(true);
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
	expect((await request(`${path}/reconnect`, "POST")).status).toBe(404);
	expect(await (await request("apps")).json()).toEqual([]);
});

it("returns a JSON-RPC parse error for an unreadable peer message and rejects missing peers", async () => {
	const oversized = await request("a2a", "POST", "x".repeat(28 * 1024 * 1024));
	expect(oversized.status).toBe(413);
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
	const rules = await host.db.approvals.listRules();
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
	const blocked = await host.db.approvals.createRule({ ...rule, scopePattern: scope(original) });
	const partial = await host.db.approvals.createRule({
		...rule,
		scopePattern: `remote:studio:${original.slice(0, 60)}*`,
	});
	const stable = await host.db.approvals.createRule({ ...rule, scopePattern: scope(original.slice(0, -1)) });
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
	const allow = await host.db.approvals.createRule({ ...base, toolName: alias, decision: "allow" });
	const deny = await host.db.approvals.createRule({ ...base, toolName: alias, decision: "deny" });
	const scope = (tool: string, machine = "studio") => `remote:${machine}:${tool}:sha256:hash`;
	const remote = await host.db.approvals.createRule({
		...base,
		toolName: alias,
		decision: "deny",
		scopeMatch: "exact",
		scopePattern: scope(alias),
	});
	const narrow = await host.db.approvals.createRule({
		...base,
		toolName: "*",
		decision: "allow",
		scopeMatch: "exact",
		scopePattern: scope(alias),
	});
	const stable = await host.db.approvals.createRule({ ...base, toolName: "mcp__issues__find", decision: "allow" });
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
	const { approval } = await host.db.approvals.request({ ...input, toolCallId: "1" });
	await host.db.approvals.decide(approval.id, "allow_conversation");
	await host.db.approvals.request({ ...input, toolCallId: "2" });
	const oldRule = await migrateApprovalRules();
	expect(oldRule(allow.id).decision).toBe("ask");
	expect(oldRule(stable.id).decision).toBe("allow");
	expect(matchesApprovalRule(oldRule(remote.id), input.agentId, dotted, scope(dotted), alias)).toBe(true);
	expect(matchesApprovalRule(oldRule(remote.id), input.agentId, dotted, scope(dotted, "other"), alias)).toBe(false);
	expect(oldRule(narrow.id).decision).toBe("ask");
	for (const tool of [alias, dotted]) {
		expect(matchesApprovalRule(oldRule(deny.id), input.agentId, tool, input.scope, alias)).toBe(true);
	}
	expect(await host.db.approvals.hasConversationAllowance(input.channelId, input.agentId, alias, input.scope)).toBe(
		false,
	);
	expect((await host.db.approvals.byRunCall(input.runId, "2"))?.status).toBe("cancelled");
	const fresh = await host.db.approvals.createRule({ ...base, toolName: alias, decision: "allow" });
	await reopen();
	const saved = expectPresent((await host.db.approvals.listRules()).find((r) => r.id === fresh.id));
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
		code_challenge_methods_supported: ["S256"],
	};
	const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
		throw new Error("Unexpected request");
	});
	try {
		await expect(host.mcp.oauth.begin("missing", redirect)).rejects.toThrow("Enable this MCP app");
		const missing = new Response("Not found", { status: 404 });
		fetcher.mockResolvedValueOnce(missing).mockResolvedValueOnce(new Response(null, { status: 404 }));
		await expect(requestSignIn()).rejects.toThrow("does not advertise MCP");
		expect(fetcher).toHaveBeenCalledTimes(2);
		expect(missing.bodyUsed).toBe(true);
		const unavailable = new Response("Try again", { status: 503 });
		fetcher.mockResolvedValueOnce(unavailable);
		await expect(requestSignIn()).rejects.toThrow("sign-in settings");
		expect(unavailable.bodyUsed).toBe(true);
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

it.each(["apps", "a2a/peers", "ai/endpoint", "ai/endpoint/discover"])(
	"refuses embedded credentials at %s before the address can be stored or returned",
	async (path) => {
		const url = "http://user:private-value@127.0.0.1:9";
		const response = await request(path, "POST", {
			id: "local-provider",
			name: "Local",
			transport: "http",
			url,
			baseUrl: url,
			models: ["local"],
		});
		expect(response.status).toBe(400);
		expect(await response.text()).not.toContain("private-value");
		expect(await host.db.listMcpServersRaw()).toEqual([]);
		expect(await host.db.listA2aPeersRaw()).toEqual([]);
		expect(await host.db.customProviders.list()).toEqual([]);
	},
);

it.each([401, 404])(
	"withdraws tools after HTTP %i and only recovers an expired session automatically",
	async (status) => {
		const url = "https://calendar.example.test/mcp";
		let calls = 0;
		let catalogs = 0;
		const callApp = await chatAppCaller(host);
		const delayed = Promise.withResolvers<void>();
		const renewal = Promise.withResolvers<void>();
		const remote = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
			if (init?.method === "DELETE") return new Response(null, { status: 204 });
			const { method, id, params } = JSON.parse(String(init?.body));
			if (method === "initialize" && catalogs > 0) await renewal.promise;
			if (method === "initialize")
				return Response.json(
					{
						jsonrpc: "2.0",
						id,
						result: { protocolVersion: "1", serverInfo: { name: "Calendar" }, capabilities: { tools: {} } },
					},
					{ headers: { "mcp-session-id": "sample" } },
				);
			if (method === "notifications/initialized") return new Response(null, { status: 202 });
			if (method === "tools/list") {
				catalogs++;
				return Response.json({ jsonrpc: "2.0", id, result: { tools: [{ name: "today", inputSchema: {} }] } });
			}
			if (params?.arguments?.pending) {
				await delayed.promise;
				return Response.json([
					{ jsonrpc: "2.0", method: "notifications/tools/list_changed" },
					{ jsonrpc: "2.0", id, result: { content: [] } },
				]);
			}
			calls++;
			return new Response("Rejected by service", { status });
		});
		try {
			const { id } = await host.mcp.addServer({
				name: "Calendar",
				transport: "http",
				command: null,
				url,
				bearerToken: "private-value",
				env: {},
				args: [],
				agentIds: [],
			});
			expect(host.mcp.sources).toHaveLength(1);
			const prior = status === 401 ? callApp(id, "today", { pending: true }) : undefined;
			await expect(callApp(id, "today", {})).rejects.toThrow();
			delayed.resolve();
			if (prior) await expect(prior).rejects.toThrow(/access changed/);
			expect(catalogs).toBe(1);
			expect(host.mcp.sources).toEqual([]);
			await expect(callApp(id, "today", {})).rejects.toThrow(/Reconnect/);
			if (status === 401) {
				expect(await host.mcp.listServers()).toMatchObject([{ status: "error", tools: [] }]);
				renewal.resolve();
				await host.mcp.connect(id);
			} else {
				await vi.waitFor(async () =>
					expect(await host.mcp.listServers()).toMatchObject([{ status: "connecting", tools: [] }]),
				);
				renewal.resolve();
				await vi.waitFor(() => expect(host.mcp.sources).toHaveLength(1));
			}
			expect(catalogs).toBe(2);
			expect(host.mcp.sources).toHaveLength(1);
			expect(calls).toBe(1);
		} finally {
			delayed.resolve();
			renewal.resolve();
			await host.mcp.close();
			remote.mockRestore();
		}
	},
);

it("validates direct app and peer registrations before discovery", async () => {
	const url = "https://owner:private-value@127.0.0.1:9";
	const remote = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No request expected"));
	try {
		await expect(host.a2a.addPeer({ name: "Peer", url })).rejects.toThrow(/credentials/);
		await expect(
			host.mcp.addServer({ name: "App", transport: "http", url, command: null, args: [], agentIds: [], env: {} }),
		).rejects.toThrow(/credentials/);
		expect(remote).not.toHaveBeenCalled();
	} finally {
		remote.mockRestore();
	}
});

it("refuses mismatched fields before a connection is saved or launched", async () => {
	const remote = { name: "Remote", transport: "http", url: "https://demo.example/mcp" };
	const local = { name: "Local", transport: "stdio", command: "no-such-program-here" };
	const connect = vi.spyOn(host.mcp, "connect").mockResolvedValue();
	for (const draft of [
		{ ...remote, args: ["private-value"] },
		{ ...remote, cwd: dir },
		{ ...local, cwd: "relative" },
		{ ...local, cwd: join(dir, "missing") },
		{ ...remote, env: { KEY: "private-value" } },
		{ ...remote, bearerToken: "private-value\nmore" },
		{ ...local, bearerToken: "private-value" },
		{ ...local, env: { "INVALID KEY": "private-value" } },
		{ ...local, args: ["private-value\0"] },
	]) {
		const reply = await request("apps", "POST", draft);
		expect(reply.status).toBe(400);
		expect(await reply.text()).not.toContain("private-value");
	}
	expect(await host.db.listMcpServersRaw()).toEqual([]);
	expect(connect).not.toHaveBeenCalled();
});

it("retries discovery once the failed session finishes closing", async () => {
	const deleting = Promise.withResolvers<void>();
	const cleanup = Promise.withResolvers<void>();
	let attempts = 0;
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	const remote = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
		if (init?.method === "DELETE") {
			deleting.resolve();
			await cleanup.promise;
			return new Response(null, { status: 204 });
		}
		const { id, method } = JSON.parse(String(init?.body));
		if (method === "initialize") {
			attempts++;
			return Response.json(
				{
					jsonrpc: "2.0",
					id,
					result: { protocolVersion: "1", serverInfo: { name: "Books" }, capabilities: { tools: {} } },
				},
				{ headers: { "mcp-session-id": String(attempts) } },
			);
		}
		if (method === "notifications/initialized") return new Response(null, { status: 202 });
		if (attempts === 1) return new Response(null, { status: 503 });
		return Response.json({ jsonrpc: "2.0", id, result: { tools: [{ name: "find", inputSchema: {} }] } });
	});
	try {
		const adding = host.mcp.addServer({
			name: "Books",
			transport: "http",
			url: "https://books.example.test/mcp",
			command: null,
			args: [],
			env: {},
			agentIds: [],
		});
		await deleting.promise;
		await vi.advanceTimersByTimeAsync(3_000);
		expect(attempts).toBe(1);
		cleanup.resolve();
		await adding;
		await vi.advanceTimersByTimeAsync(10_000);
		expect(attempts).toBe(2);
		expect(await host.mcp.listServers()).toMatchObject([{ status: "connected", tools: [{ name: "find" }] }]);
	} finally {
		cleanup.resolve();
		await host.mcp.close();
		vi.useRealTimers();
		remote.mockRestore();
	}
});

it.each(["recover", "disable", "exhaust", "denied", "credentials", "long wait", "date", "cancel retry"] as const)(
	"limits automatic reconnection to unavailable apps (%s)",
	async (scenario) => {
		const { id } = await host.db.createMcpServer({
			slug: "books",
			name: "Books",
			transport: "http",
			url: "https://books.example.test/mcp",
			command: null,
			args: [],
			agentIds: [],
			envEnc: null,
		});
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
		const attempts: number[] = [];
		const start = Date.now();
		const remote = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
			const rpc = JSON.parse(String(init?.body));
			if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
			if (rpc.method === "initialize") {
				attempts.push(Date.now() - start);
				if (scenario === "credentials") return new Response(null, { status: 401 });
				if (scenario === "long wait") return new Response(null, { status: 429, headers: { "Retry-After": "900" } });
				if (scenario === "date")
					return new Response(null, {
						status: 503,
						headers: { "Retry-After": new Date(start + 61_000).toUTCString() },
					});
				if (scenario === "denied") return new Response(null, { status: 403 });
				if (attempts.length === 1)
					return new Response("unavailable", { status: 503, headers: { "Retry-After": "7" } });
				if (attempts.length === 2) throw new TypeError("Network unavailable");
				if (scenario === "exhaust") return new Response(null, { status: 504 });
				return Response.json({
					jsonrpc: "2.0",
					id: rpc.id,
					result: {
						protocolVersion: "2025-03-26",
						capabilities: { tools: {} },
						serverInfo: { name: "Books", version: "1" },
					},
				});
			}
			return Response.json({
				jsonrpc: "2.0",
				id: rpc.id,
				result: { tools: [{ name: "find", inputSchema: { type: "object" } }] },
			});
		});
		try {
			await host.mcp.connect(id);
			const [first] = await host.mcp.listServers();
			expect(first?.status).toBe("error");
			if (scenario === "date") {
				expect(Date.parse(first?.retryAt ?? "")).toBe(Math.floor((start + 61_000) / 1000) * 1000);
				return;
			}
			const retry = scenario !== "denied" && scenario !== "credentials" && scenario !== "long wait";
			expect(first?.retryAt).toBe(retry ? new Date(start + 7000).toISOString() : undefined);
			if (scenario === "disable") await host.mcp.updateServer(id, { enabled: false });
			if (scenario === "cancel retry") await host.mcp.disconnect(id);
			await vi.advanceTimersByTimeAsync(120_000);
			const [last] = await host.mcp.listServers();
			expect(last?.retryAt).toBeUndefined();
			if (scenario === "recover") {
				expect(attempts).toEqual([0, 7000, 11000]);
				expect(last).toMatchObject({ status: "connected", tools: [{ name: "find" }] });
			} else if (scenario === "exhaust") {
				expect(attempts).toEqual([0, 7000, 11000, 19000, 35000, 67000]);
				expect(last?.status).toBe("error");
			} else expect(attempts).toEqual([0]);
		} finally {
			vi.useRealTimers();
			remote.mockRestore();
		}
	},
);

it("binds a saved GitHub registration to the built-in service, even across sign-out and changed discovery", async () => {
	const endpoint = "https://api.githubcopilot.com/mcp/";
	const issuer = "https://github.com/login/oauth";
	const registered = {
		method: "registration" as const,
		client: { clientId: "my-desktop", clientSecret: "local-fixture-only" },
	};
	const exchanges: URLSearchParams[] = [];
	let changed = false;
	const original = globalThis.fetch;
	vi.stubEnv("TOME_GITHUB_CLIENT_ID", undefined);
	vi.stubEnv("TOME_GITHUB_CLIENT_SECRET", undefined);
	const network = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const address = String(input);
		if (address.startsWith(`${host.url}/`)) return original(input, init);
		if (address === endpoint)
			return new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer scope="read:user"' } });
		if (address === "https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/")
			return Response.json({ resource: endpoint, authorization_servers: [issuer] });
		if (address === "https://github.com/.well-known/oauth-authorization-server/login/oauth")
			return Response.json({
				issuer,
				authorization_endpoint: `${issuer}/authorize`,
				token_endpoint: changed ? "https://other.example/token" : `${issuer}/access_token`,
				code_challenge_methods_supported: ["S256"],
				response_types_supported: ["code"],
				authorization_response_iss_parameter_supported: true,
			});
		if (address === `${issuer}/access_token`) {
			exchanges.push(new URLSearchParams(String(init?.body)));
			return Response.json({ access_token: "session-fixture", token_type: "bearer" });
		}
		throw new Error(`Unexpected network call: ${address}`);
	});
	try {
		const alias = await host.mcp.addServer({
			name: "GitHub custom endpoint",
			transport: "http",
			url: "https://API.GITHUBcopilot.com:443/mcp/",
			browserSignIn: true,
			args: [],
			env: {},
			command: null,
			agentIds: ["agent-tome"],
		});
		expect(alias).toMatchObject({ clientSetup: "required", signInRequired: true });
		expect(await host.mcp.changeAuthentication(alias.id, registered)).toMatchObject({ clientSetup: "saved" });
		await host.mcp.removeServer(alias.id);
		const app = await host.mcp.addServer({
			name: "GitHub",
			transport: "http",
			url: endpoint,
			args: [],
			env: {},
			command: null,
			agentIds: ["agent-tome"],
		});
		const id = app.id;
		const register = (data: unknown) => request(`apps/${id}/authentication`, "POST", data);
		const callback = `${host.url}/app-sign-in-callback`;
		expect(app).toMatchObject({ clientSetup: "required", signInRequired: true });
		await expect(host.mcp.beginSignIn(id, callback)).rejects.toThrow(/registered client/);
		vi.stubEnv("TOME_GITHUB_CLIENT_ID", "host-client");
		vi.stubEnv("TOME_GITHUB_CLIENT_SECRET", "host-secret");
		changed = true;
		await expect(host.mcp.beginSignIn(id, callback)).rejects.toThrow(/metadata changed/);
		changed = false;
		const defaultAuth = new URL(await host.mcp.beginSignIn(id, callback));
		expect(defaultAuth.searchParams.get("client_id")).toBe("host-client");
		expect(defaultAuth.searchParams.get("code_challenge_method")).toBe("S256");
		expect(defaultAuth.href).not.toContain("host-secret");
		expect((await register({ method: "registration", client: { clientId: "missing\npart" } })).status).toBe(400);
		const saved = await register(registered);
		expect(saved.status).toBe(200);
		expect(await saved.json()).toMatchObject({ clientSetup: "saved" });
		const complete = async () => {
			const auth = new URL(await host.mcp.beginSignIn(id, callback));
			expect(auth.searchParams.get("client_id")).toBe("my-desktop");
			expect(auth.href).not.toContain("local-fixture-only");
			await host.mcp.oauth.finish(
				new URLSearchParams({ code: "ok", iss: issuer, state: expectPresent(auth.searchParams.get("state")) }),
			);
		};
		await complete();
		await host.mcp.changeAuthentication(id, { method: "sign-out" });
		await complete();
		expect(exchanges.map((x) => x.get("client_secret"))).toEqual(["local-fixture-only", "local-fixture-only"]);
		expect(JSON.stringify(await host.mcp.listServers())).not.toMatch(/my-desktop|local-fixture-only|session-fixture/);
		expect(JSON.stringify(await host.db.listMcpServersRaw())).not.toContain("local-fixture-only");
		changed = true;
		await expect(host.mcp.beginSignIn(id, callback)).rejects.toThrow(/metadata changed/);
		expect(exchanges).toHaveLength(2);
		const other = await host.mcp.addServer({
			name: "Other",
			transport: "http",
			url: "https://example.test/",
			browserSignIn: true,
			args: [],
			env: {},
			agentIds: [],
			command: null,
		});
		const invalid = await request(`apps/${other.id}/authentication`, "POST", registered);
		expect(invalid.status).toBe(400);
		expect(await invalid.text()).not.toContain("local-fixture-only");
	} finally {
		network.mockRestore();
		vi.unstubAllEnvs();
	}
});

it("requires HTTPS for off-device credentials before saving, changing a login or reconnecting a saved server", async () => {
	const original = globalThis.fetch;
	const calls: string[] = [];
	vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		if (String(input).startsWith(host.url)) return original(input, init);
		calls.push(String(input));
		return new Response(null, { status: 401 });
	});
	try {
		const url = "http://remote.example.test/mcp";
		const config = { transport: "http", name: "Personal", url, bearerToken: "private-value" };
		for (const row of [
			config,
			{ ...config, bearerToken: undefined, browserSignIn: true },
			{ ...config, bearerToken: undefined, url: "https://remote.example.test/mcp?access_token=private-value" },
		]) {
			const result = await request("apps", "POST", row);
			expect(result.status).toBe(400);
			expect(await result.text()).not.toContain("private-value");
		}
		expect(await host.db.listMcpServersRaw()).toEqual([]);
		expect(calls).toHaveLength(0);
		const saved = await request("apps", "POST", { ...config, url: "https://remote.example.test/mcp" });
		expect(saved.status).toBe(201);
		const app = await saved.json();
		calls.length = 0;
		await host.db.sqlite.run("UPDATE tome_app_mcp_servers SET url=? WHERE id=?", url, app.id);
		await host.mcp.connect(app.id);
		const [record] = await host.mcp.listServers();
		expect(record).toMatchObject({ status: "error", lastError: expect.stringContaining("HTTPS") });
		expect(
			(await request(`apps/${app.id}/authentication`, "POST", { method: "token", bearerToken: "another" })).status,
		).toBe(400);
		expect(calls).toHaveLength(0);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("keeps login material in a legacy address out of the workspace and asks for a replacement", async () => {
	const { id } = await host.db.createMcpServer({
		name: "Old service",
		slug: "old-service",
		transport: "http",
		command: null,
		url: "https://name:mistake@example.test/mcp?api_key=mistake#mistake",
		args: [],
		envEnc: null,
		agentIds: [],
	});
	const original = globalThis.fetch;
	const calls: string[] = [];
	vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		if (String(input).startsWith(host.url)) return original(input, init);
		calls.push(String(input));
		return new Response(null, { status: 401 });
	});
	try {
		await host.mcp.connect(id);
		const [app] = await host.mcp.listServers();
		expect(app).toMatchObject({ id, url: "https://example.test", reenterAddress: true, status: "error" });
		expect(app?.signInRequired).toBeFalsy();
		for (const path of ["apps", "bootstrap"]) {
			const response = await request(path);
			expect(response.status).toBe(200);
			expect(await response.text()).not.toContain("mistake");
		}
		await host.db.sqlite.run(
			"UPDATE tome_app_mcp_servers SET url=? WHERE id=?",
			"https://example.test/mcp?access_token=mistake",
			id,
		);
		await expect(host.mcp.beginSignIn(id, "http://127.0.0.1/redirect")).rejects.toThrow(/credentials/);
		expect(calls).toHaveLength(0);
	} finally {
		vi.unstubAllGlobals();
	}
});
