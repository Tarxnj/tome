import { expect, it } from "vitest";
import { McpClient, HttpMcpTransport, createInMemoryMcpPair } from "../src/client-entry.ts";

const version = "2026-07-28";
const peer = { name: "Mailbox", version: "2" };
const discovery = {
	supportedVersions: [version],
	capabilities: { tools: {}, resources: {}, prompts: {} },
	instructions: "Read the inbox",
	_meta: { "io.modelcontextprotocol/serverInfo": peer },
};

function provider(run: (method: string, params: Record<string, unknown>) => unknown, status = 400) {
	const posts: { method: string; headers: Headers; params: Record<string, unknown> }[] = [];
	const transport = new HttpMcpTransport({
		url: "https://mail.example/mcp",
		fetch: async (_url, init) => {
			const headers = new Headers(init?.headers);
			const { id, method, params } = JSON.parse(String(init?.body));
			posts.push({ method: init?.method === "POST" ? method : "DELETE", headers, params });
			if (method === "initialize")
				return Response.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unknown" } }, { status });
			const result = run(method, params);
			return Response.json({ jsonrpc: "2.0", id, result }, { headers: { "mcp-session-id": "ignore-me" } });
		},
	});
	return { posts, transport };
}

it("discovers a stateless app then mirrors tool and nested argument metadata without opening a session", async () => {
	const nested = {
		type: "object",
		properties: {
			team: { type: "integer", "x-mcp-header": "Team" },
			label: { type: "string", "x-mcp-header": "Title" },
		},
	};
	const { posts, transport } = provider((method) => {
		if (method === "server/discover") return discovery;
		if (method === "tools/list")
			return {
				tools: [
					{
						name: "look up",
						inputSchema: {
							type: "object",
							properties: {
								user: nested,
								include: { type: "boolean", "x-mcp-header": "Include" },
								absent: { type: "string", "x-mcp-header": "Missing" },
							},
						},
					},
				],
			};
		if (method === "tools/call") return { structuredContent: [1, "new"], resultType: "complete" };
		if (method === "resources/read") return { contents: [] };
		if (method === "prompts/get") return { messages: [] };
		throw new Error(`Unexpected method ${method}`);
	});
	const client = new McpClient({ transport, clientInfo: { name: "Reader", version: "2" } });
	try {
		expect(await client.connect()).toMatchObject({
			serverInfo: peer,
			protocolVersion: version,
			instructions: "Read the inbox",
		});
		expect(client.connected).toBe(true);
		expect(await client.listTools()).toHaveLength(1);
		expect(await client.callTool("look up", { user: { team: 7, label: "Hello, 世界" }, include: false })).toEqual({
			content: [],
			structuredContent: [1, "new"],
		});
		await client.readResource("file:///projects/新");
		await client.getPrompt("=?base64?literal?=");
		await client.ping();
		expect(transport.sessionId).toBeUndefined();
	} finally {
		await client.close();
	}
	expect(posts.map((p) => p.method)).toEqual([
		"initialize",
		"server/discover",
		"tools/list",
		"tools/call",
		"resources/read",
		"prompts/get",
		"server/discover",
	]);
	for (const item of posts.slice(1)) {
		expect(item.headers.get("mcp-protocol-version")).toBe(version);
		expect(item.headers.get("mcp-method")).toBe(item.method);
		expect(item.headers.has("mcp-session-id")).toBe(false);
		expect(item.params._meta).toMatchObject({
			"io.modelcontextprotocol/protocolVersion": version,
			"io.modelcontextprotocol/clientInfo": { name: "Reader", version: "2" },
			"io.modelcontextprotocol/clientCapabilities": {},
		});
	}
	const call = posts[3]?.headers;
	expect(call?.get("mcp-name")).toBe("look up");
	expect(call?.get("mcp-param-team")).toBe("7");
	expect(call?.get("mcp-param-include")).toBe("false");
	expect(call?.get("mcp-param-title")).toBe("=?base64?SGVsbG8sIOS4lueVjA==?=");
	expect(call?.has("mcp-param-missing")).toBe(false);
	for (const [index, name] of [
		[4, "file:///projects/新"],
		[5, "=?base64?literal?="],
	] as const) {
		expect(posts[index]?.headers.get("mcp-name")).toBe(`=?base64?${Buffer.from(name).toString("base64")}?=`);
	}
});

it.each([401, 403, 429, 500, 503])("does not retry a refused or unavailable connection (%d)", async (status) => {
	const { posts, transport } = provider(() => discovery, status);
	const client = new McpClient({ transport });
	await expect(client.connect()).rejects.toMatchObject({ code: status });
	expect(posts.map((p) => p.method)).toEqual(["initialize"]);
});

it("uses the protocol on a message transport and refuses to retry ordinary tool failures", async () => {
	const [a, b] = createInMemoryMcpPair();
	const methods: string[] = [];
	b.onmessage = (msg) => {
		if (!("method" in msg) || !msg.method || !("id" in msg)) return;
		methods.push(msg.method);
		const { id } = msg;
		void b.send(
			msg.method === "server/discover"
				? { jsonrpc: "2.0", id, result: discovery }
				: { jsonrpc: "2.0", id, error: { code: -32601, message: "Not available" } },
		);
	};
	const client = new McpClient({ transport: a });
	try {
		await client.connect();
		await expect(client.callTool("update")).rejects.toMatchObject({ code: -32601 });
		expect(methods).toEqual(["initialize", "server/discover", "tools/call"]);
	} finally {
		await client.close();
	}
});

it("can pin the connection style and reject an unsupported protocol", async () => {
	const { transport, posts } = provider(() => ({ ...discovery, supportedVersions: ["1900-01-01"] }));
	const client = new McpClient({ transport, protocol: "stateless" });
	await expect(client.connect()).rejects.toThrow(/version/i);
	expect(posts.map((p) => p.method)).toEqual(["server/discover"]);
	const old = provider(() => discovery);
	await expect(new McpClient({ transport: old.transport, protocol: "session" }).connect()).rejects.toMatchObject({
		code: 400,
	});
	expect(old.posts).toHaveLength(1);
});

it("honors session pinning when the server offers a stateless connection during initialization", async () => {
	const [wire, other] = createInMemoryMcpPair();
	const requests: string[] = [];
	other.onmessage = (request) => {
		if (!request.method || request.id === undefined) return;
		requests.push(request.method);
		void other.send({
			jsonrpc: "2.0",
			id: request.id,
			result: { protocolVersion: version, capabilities: {}, serverInfo: peer },
		});
	};
	const client = new McpClient({ transport: wire, protocol: "session" });
	try {
		await expect(client.connect()).rejects.toThrow(/session-based/);
		expect(requests).toEqual(["initialize"]);
	} finally {
		await client.close();
	}
});

it.each([
	{},
	{ ...discovery, supportedVersions: [false, version] },
	{ ...discovery, capabilities: null },
	{ ...discovery, _meta: [] },
])("rejects malformed discovery fields", async (result) => {
	const { transport } = provider(() => result);
	const client = new McpClient({ transport, protocol: "stateless" });
	await expect(client.connect()).rejects.toThrow(/discovery|version/i);
	await client.close();
});

it("ignores only invalid tool definitions and never mirrors a value outside an advertised path", async () => {
	const header = { type: "string", "x-mcp-header": "Claim" };
	const tools = [
		{ type: "object", properties: { a: header, b: { ...header, "x-mcp-header": "claim" } } },
		{ anyOf: [{ properties: { a: header } }] },
		{ type: "object", properties: { a: { ...header, type: "number" } } },
		{ type: "object", properties: { a: { ...header, "x-mcp-header": "bad\nheader" } } },
		header,
		{ type: "object", properties: { safe: header, qty: { type: "integer", "x-mcp-header": "Count" } } },
	].map((inputSchema, i) => ({ name: `tool${i}`, inputSchema }));
	const { transport, posts } = provider((method) =>
		method === "server/discover" ? discovery : method === "tools/list" ? { tools } : { content: [] },
	);
	const rejected: unknown[] = [];
	const client = new McpClient({ transport, protocol: "stateless", onError: (error) => rejected.push(error) });
	try {
		await client.connect();
		expect((await client.listTools()).map((tool) => tool.name)).toEqual(["tool5"]);
		expect(rejected).toHaveLength(5);
		await expect(client.callTool("tool5", { qty: 2 ** 54 })).rejects.toThrow(/integer/i);
		await client.callTool("tool5", { other: "private", safe: " padded " });
		expect(posts.at(-1)?.headers.get("mcp-param-claim")).toBe("=?base64?IHBhZGRlZCA=?=");
		expect(posts.at(-1)?.headers.has("mcp-param-count")).toBe(false);
		expect(posts.filter((p) => p.method === "tools/call")).toHaveLength(1);
	} finally {
		await client.close();
	}
});
