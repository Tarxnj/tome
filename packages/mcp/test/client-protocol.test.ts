import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRegistry, createRuntime, defineExtension, defineTool } from "@tome/agent";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxText,
	fauxToolCall,
	getCurrentSystemPrompt,
	Type,
} from "@tome/ai";
import { isRecord } from "@tome/kit/json";
import { createCodemodeExtension, createToolSearchExtension } from "@tome/tools";
import { afterEach, describe, expect, it } from "vitest";
import {
	createInMemoryMcpPair,
	createMcpExtension,
	HttpMcpTransport,
	McpClient,
	McpManager,
	isTransportMessage,
	mcpToolOutput,
	type McpToolDefinition,
	type McpOutputFile,
} from "../src/index.ts";
import { StdioMcpTransport } from "../src/stdio.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
	while (cleanups.length > 0) {
		await cleanups.pop()?.();
	}
});

describe("@tome/mcp", () => {
	it("supports initialize, paginated tools/list, tools/call, resources, prompts, and live notifications/tools/list_changed hot reload", async () => {
		const [clientTransport, serverTransport] = createInMemoryMcpPair();
		let toolList: McpToolDefinition[] = [
			{
				name: "weather_lookup",
				description: "Get weather forecast for a city",
				inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
				annotations: { readOnlyHint: true },
			},
			{
				name: "ticket_create",
				description: "Create a support ticket",
				inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
			},
		];

		serverTransport.onmessage = (req) => {
			if (req.id === undefined || req.method === undefined) return;
			const reply = (result: unknown) => void serverTransport.send({ jsonrpc: "2.0", id: req.id, result });

			if (req.method === "initialize") {
				reply({
					protocolVersion: "2025-03-26",
					capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} },
					serverInfo: { name: "demo-mcp", version: "1.0.0" },
					instructions: "Use demo tools for weather and tickets.",
				});
				return;
			}
			if (req.method === "tools/list") {
				if (!req.params?.cursor) {
					reply({ tools: toolList.slice(0, 1), nextCursor: toolList.length > 1 ? "page2" : undefined });
				} else {
					reply({ tools: toolList.slice(1) });
				}
				return;
			}
			if (req.method === "tools/call") {
				const name = String(req.params?.name ?? "");
				const args = isRecord(req.params?.arguments) ? req.params.arguments : {};
				if (name === "weather_lookup") {
					reply({
						content: [
							{ type: "text", text: `Sunny in ${args.city}` },
							{ type: "resource", resource: { uri: "weather://empty", text: "" } },
							{ type: "resource", resource: { uri: "weather://report", text: "Morning" } },
							{
								type: "resource",
								resource: { uri: "weather://data", mimeType: "application/pdf", blob: "AQ==" },
							},
							{ type: "image", mimeType: "image/png", data: "AQ==" },
							{ type: "audio", mimeType: "audio/wav", data: "Ag==" },
						],
					});
					return;
				}
				if (name === "hot_tool") {
					reply({ content: [{ type: "text", text: "hot-reloaded-ok" }] });
					return;
				}
				reply({ content: [{ type: "text", text: `called:${name}` }] });
				return;
			}
			if (req.method === "resources/list") {
				reply({ resources: [{ uri: "memo://guide", name: "Guide", mimeType: "text/plain" }] });
				return;
			}
			if (req.method === "resources/templates/list") {
				reply({ resourceTemplates: [{ uriTemplate: "memo://issues/{number}", name: "Issue" }] });
				return;
			}
			if (req.method === "resources/read") {
				reply({ contents: [{ uri: String(req.params?.uri), text: "Guide body text" }] });
				return;
			}
			if (req.method === "prompts/list") {
				reply({ prompts: [{ name: "triage", description: "Triage a bug" }] });
				return;
			}
			if (req.method === "prompts/get") {
				reply({
					description: "Triage prompt",
					messages: [
						{
							role: "user",
							content: {
								type: "text",
								text: `Triage: ${String(isRecord(req.params?.arguments) && req.params.arguments.issue)}`,
							},
						},
					],
				});
			}
		};

		const registry = createRegistry();
		let reloadCount = 0;
		const manager = new McpManager({
			registry,
			onServerReload: () => {
				reloadCount++;
			},
		});
		cleanups.push(() => manager.close());

		const status = await manager.addServer({ id: "demo", transport: clientTransport });
		expect(status.connected).toBe(true);
		expect(status.toolCount).toBe(2);
		expect(status.resourceCount).toBe(1);
		expect(status.promptCount).toBe(1);
		expect(reloadCount).toBe(1);

		const client = expectPresent(manager.client("demo"));
		expect(client.protocolVersion).toBe("2025-03-26");
		const nested = await createMcpExtension(client, { callers: ["tools"] });
		const registrations = createRegistry([nested.extension]).snapshot().tools();
		expect(registrations.map((r) => r.tool.name)).toContain("mcp__demo-mcp__list_resources");
		for (const { tool } of registrations) expect(tool.callers, tool.name).toEqual(["tools"]);
		const resContent = await client.readResource("memo://guide");
		expect(resContent[0]?.text).toBe("Guide body text");
		const prompt = await client.getPrompt("triage", { issue: "#42" });
		expect(prompt.messages[0]?.content).toEqual({ type: "text", text: "Triage: #42" });

		const models = createModels();
		const scripted = fauxProvider();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const runtime = createRuntime({ models, registry });
		cleanups.push(() => runtime.close());
		let system = "";
		scripted.setResponses([
			(ctx) => {
				system = getCurrentSystemPrompt(ctx.messages);
				return fauxAssistantMessage(
					[
						fauxToolCall("mcp__demo__list_resources", {}),
						fauxToolCall("mcp__demo__weather_lookup", { city: "York" }),
						fauxToolCall("mcp__demo__read_resource", { uri: "memo://guide" }),
						fauxToolCall("mcp__demo__get_prompt", { name: "triage", arguments: { issue: "#73" } }),
					],
					{ stopReason: "toolUse" },
				);
			},
			fauxAssistantMessage("Ready"),
		]);
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const result = await chat.prompt("Use the guide to triage #73");
		expect(system).toContain("Use demo tools for weather and tickets.");
		expect(system).toContain("triage");
		const output = result.messages.filter((m) => m.role === "toolResult").map((m) => JSON.stringify(m.content));
		expect(output[0]).toContain("memo://issues/{number}");
		expect(output).toEqual([
			expect.stringContaining("memo://guide"),
			expect.stringContaining("Sunny in York"),
			expect.stringContaining("Guide body text"),
			expect.stringContaining("Triage: #73"),
		]);

		const weather = result.messages.find(
			(m) => m.role === "toolResult" && m.toolName === "mcp__demo__weather_lookup",
		);
		expect(weather?.content).toEqual([
			{ type: "text", text: "Sunny in York" },
			{ type: "text", text: "[resource weather://empty]\n" },
			{ type: "text", text: "[resource weather://report]\nMorning" },
			{ type: "text", text: "[resource weather://data] (application/pdf)" },
			{ type: "image", mimeType: "image/png", data: "AQ==" },
			{ type: "text", text: expect.stringContaining("audio/wav") },
		]);

		// Simulate server dynamically adding a tool and emitting notifications/tools/list_changed
		toolList = [
			...toolList,
			{ name: "hot_tool", description: "Added dynamically", inputSchema: { type: "object", properties: {} } },
		];
		await serverTransport.send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
		await new Promise((r) => setTimeout(r, 30));

		expect(reloadCount).toBe(2);
		const toolNames = registry
			.snapshot()
			.tools()
			.map((t) => t.tool.name);
		expect(toolNames).toContain("mcp__demo__hot_tool");
		expect(toolNames).toContain("mcp__demo__read_resource");
		expect(toolNames).toContain("mcp__demo__get_prompt");
	});

	it("integrates deferred MCP tools seamlessly with @tome/tools tool_search (BM25) in a live agent run", async () => {
		const [clientTransport, serverTransport] = createInMemoryMcpPair();
		serverTransport.onmessage = (req) => {
			if (req.id === undefined || req.method === undefined) return;
			const reply = (result: unknown) => void serverTransport.send({ jsonrpc: "2.0", id: req.id, result });
			if (req.method === "initialize") {
				reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "crm" } });
			} else if (req.method === "tools/list") {
				reply({
					tools: [
						{
							name: "lookup_invoice",
							description: "Retrieve customer invoice status by invoice number",
							inputSchema: {
								type: "object",
								properties: { invoiceId: { type: "string" } },
								required: ["invoiceId"],
							},
						},
					],
				});
			} else if (req.method === "tools/call") {
				reply({ content: [{ type: "text", text: "Invoice INV-9 is PAID" }] });
			}
		};

		const client = new McpClient({ transport: clientTransport });
		await client.connect();
		cleanups.push(() => client.close());

		const { extension } = await createMcpExtension(client, { name: "crm", prefix: "crm__", deferred: true });
		const registry = createRegistry([createToolSearchExtension(), extension]);

		const scripted = fauxProvider();
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("tool_search", { query: "invoice status" })]),
			fauxAssistantMessage([fauxToolCall("crm__lookup_invoice", { invoiceId: "INV-9" })]),
			fauxAssistantMessage([fauxText("Invoice INV-9 is paid.")]),
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const runtime = createRuntime({ models, registry });
		cleanups.push(() => runtime.close());

		const conv = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const res = await conv.prompt("Check invoice INV-9");
		expect(res.submission.status).toBe("done");
		const toolResults = res.messages.filter((m) => m.role === "toolResult");
		expect(toolResults).toHaveLength(2);
		expect(JSON.stringify(toolResults[1]?.content)).toContain("Invoice INV-9 is PAID");
	});

	it("speaks Streamable HTTP (JSON + SSE) with Mcp-Session-Id via HttpMcpTransport", async () => {
		let deletedSession: string | undefined;
		const versions: string[] = [];
		const server = createServer(async (req, res) => {
			if (req.method === "DELETE") {
				deletedSession = String(req.headers["mcp-session-id"] ?? "");
				res.writeHead(204);
				res.end();
				return;
			}
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(Buffer.from(chunk));
			const payload: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
			if (!isTransportMessage(payload)) throw new Error("Expected JSON-RPC");
			if (payload.method !== "initialize") versions.push(String(req.headers["mcp-protocol-version"]));
			if (payload.id === undefined) {
				res.writeHead(202);
				res.end();
				return;
			}
			if (payload.method === "initialize") {
				res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-123" });
				res.end(
					JSON.stringify({
						jsonrpc: "2.0",
						id: payload.id,
						result: {
							protocolVersion: "2025-03-26",
							capabilities: { tools: {} },
							serverInfo: { name: "http-srv" },
						},
					}),
				);
				return;
			}
			if (payload.method === "tools/list") {
				res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "sess-123" });
				res.write(
					`event: message\ndata: ${JSON.stringify({
						jsonrpc: "2.0",
						id: payload.id,
						result: {
							tools: [{ name: "sse_echo", description: "Echo over SSE", inputSchema: { type: "object" } }],
						},
					})}\r\n\r`,
				);
				setTimeout(() => res.write("\n"), 10);
				return;
			}
			if (payload.method === "tools/call") {
				res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-123" });
				res.end(
					JSON.stringify({
						jsonrpc: "2.0",
						id: payload.id,
						result: { content: [{ type: "text", text: "sse-ok" }] },
					}),
				);
			}
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("Missing fixture address");
		const { port } = address;

		const transport = new HttpMcpTransport({ url: `http://127.0.0.1:${port}/mcp` });
		const client = new McpClient({ transport });
		await client.connect();
		expect(transport.sessionId).toBe("sess-123");
		const tools = await client.listTools();
		expect(tools.map((t) => t.name)).toEqual(["sse_echo"]);
		const call = await client.callTool("sse_echo", {});
		expect(call.content).toEqual([{ type: "text", text: "sse-ok" }]);
		await client.close();
		expect(deletedSession).toBe("sess-123");
		expect(versions).toEqual(["2025-03-26", "2025-03-26", "2025-03-26"]);
	});

	it("connects to a real child-process MCP server via StdioMcpTransport", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-mcp-stdio-"));
		cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
		const serverScript = join(dir, "server.mjs");
		writeFileSync(
			serverScript,
			`import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
	if (!line.trim()) return;
	const msg = JSON.parse(line);
	if (msg.id === undefined) return;
	const send = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
	if (msg.method === "initialize") {
		send({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "stdio-srv", version: "1.0" } });
	} else if (msg.method === "tools/list") {
		send({ tools: [{ name: "add", description: "Add two numbers", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } } } }] });
	} else if (msg.method === "tools/call") {
		const { a = 0, b = 0 } = msg.params?.arguments ?? {};
		send({ content: [{ type: "text", text: String(a + b) }] });
	}
});
`,
		);

		const transport = new StdioMcpTransport({ command: process.execPath, args: [serverScript] });
		const client = new McpClient({ transport });
		cleanups.push(() => client.close());

		const init = await client.connect();
		expect(init.serverInfo.name).toBe("stdio-srv");
		const tools = await client.listTools();
		expect(tools.map((t) => t.name)).toEqual(["add"]);
		const res = await client.callTool("add", { a: 19, b: 23 });
		expect(res.content).toEqual([{ type: "text", text: "42" }]);
	});

	it("replies to server-initiated ping requests and disambiguates colliding sanitized tool names", async () => {
		const [clientTransport, serverTransport] = createInMemoryMcpPair();
		const serverReplies: unknown[] = [];
		serverTransport.onmessage = (req) => {
			if ("id" in req && !("method" in req)) {
				serverReplies.push(req);
				return;
			}
			if (req.id === undefined || req.method === undefined) return;
			const reply = (result: unknown) => void serverTransport.send({ jsonrpc: "2.0", id: req.id, result });
			if (req.method === "initialize") {
				reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "collide" } });
			} else if (req.method === "tools/list") {
				reply({
					tools: [
						{ name: "foo.bar", inputSchema: { type: "object" } },
						{ name: "foo/bar", inputSchema: { type: "object" } },
					],
				});
			}
		};

		const client = new McpClient({ transport: clientTransport });
		await client.connect();
		cleanups.push(() => client.close());

		await serverTransport.send({ jsonrpc: "2.0", id: "srv-ping-1", method: "ping" });
		await new Promise((r) => setTimeout(r, 15));
		expect(serverReplies).toContainEqual({ jsonrpc: "2.0", id: "srv-ping-1", result: {} });

		const { extension } = await createMcpExtension(client, { prefix: "" });
		const names = extension.tools?.map((t) => t.name);
		expect(new Set(names).size).toBe(2);
		const subset = await createMcpExtension(client, { prefix: "", includeTools: ["foo/bar"] });
		expect(subset.extension.tools?.map((t) => t.name)).toEqual(names?.slice(1));
	});
});

it.each(["offline", "server error", "expired", "unsupported"])(
	"finishes local shutdown when session cleanup is %s",
	async (mode) => {
		const transport = new HttpMcpTransport({
			url: "https://example.invalid/mcp",
			fetch: async (_url, init) => {
				if (init?.method !== "DELETE")
					return new Response(null, { status: 202, headers: { "mcp-session-id": "temporary" } });
				if (mode === "offline") throw new Error("offline");
				return new Response(null, { status: mode === "expired" ? 404 : mode === "unsupported" ? 405 : 503 });
			},
		});
		const errors: string[] = [];
		let closed = 0;
		transport.onerror = (error) => {
			errors.push(error.message);
		};
		transport.onclose = () => {
			closed++;
		};
		await transport.start();
		await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
		await transport.close();
		await transport.close();
		expect(transport.sessionId).toBeUndefined();
		expect(closed).toBe(1);
		expect(errors).toEqual(
			mode === "offline" ? ["offline"] : mode === "server error" ? [expect.stringContaining("503")] : [],
		);
	},
);

function replyingClient(result: (method: string, params: Record<string, unknown> | undefined) => unknown) {
	const [transport, server] = createInMemoryMcpPair();
	server.onmessage = (message) => {
		if (!("method" in message) || message.id === undefined) return;
		void server.send({
			jsonrpc: "2.0",
			id: message.id,
			result: result(message.method, "params" in message ? message.params : undefined),
		});
	};
	const client = new McpClient({ transport });
	cleanups.push(() => client.close());
	return client;
}

it("does not connect to an invalid server description", async () => {
	const client = replyingClient(() => ({ protocolVersion: "1", serverInfo: { name: 3 }, capabilities: {} }));
	await expect(client.connect()).rejects.toThrow(/initialize/);
});

it("delivers structured app results to other tools and validates the advertised output schema", async () => {
	const schema = { type: "object", properties: { total: { type: "integer" } }, required: ["total"] };
	const response = { structuredContent: { total: 3 } };
	const client = replyingClient((method) => {
		if (method === "initialize")
			return { serverInfo: { name: "Stock" }, protocolVersion: "2025-11-25", capabilities: { tools: {} } };
		if (method === "tools/list") return { tools: [{ name: "count", inputSchema: {}, outputSchema: schema }] };
		return response;
	});
	await client.connect();
	const { extension } = await createMcpExtension(client);
	const seen: unknown[] = [];
	const caller = defineTool({
		name: "report",
		description: "Count stock",
		parameters: Type.Object({}),
		async execute(_args, api, ctx) {
			for (const total of [3, 1.25]) {
				response.structuredContent.total = total;
				const result = await api.executeTool("mcp__stock__count", {}, ctx, { key: String(total) });
				seen.push([result.structuredOutput, !!result.isError, result.output]);
			}
			return { output: [{ type: "text", text: "Done" }] };
		},
	});
	const models = createModels();
	const provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const registry = createRegistry([extension, defineExtension({ name: "reports", tools: [caller] })]);
	const runtime = createRuntime({ models, registry });
	cleanups.push(() => runtime.close());
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("report", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done."),
	]);
	const chat = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	await chat.prompt("Count stock.");
	expect(seen).toEqual([
		[{ total: 3 }, false, [{ type: "text", text: '{"total":3}' }]],
		[undefined, true, expect.any(Array)],
	]);
});

it("accepts resource links as references without fetching the resource or accepting malformed tool schemas", async () => {
	const resource = { type: "resource_link", uri: "stock://report", name: "Report" };
	const client = replyingClient((method) =>
		method === "tools/list"
			? { tools: [{ name: "count", inputSchema: {}, outputSchema: [] }] }
			: { content: [resource] },
	);
	const result = await client.callTool("reports");
	expect(result).toEqual({ content: [resource] });
	expect(mcpToolOutput({ name: "reports", inputSchema: {} }, result).output).toEqual([
		{ type: "text", text: "[Report] stock://report" },
	]);
	await expect(client.listTools()).rejects.toThrow(/tools\/list/);
});

it("rejects malformed method results and keeps the connection usable", async () => {
	const invalid: Record<string, unknown> = {
		initialize: { protocolVersion: "1", serverInfo: { name: "test" }, capabilities: {} },
		"tools/list": { tools: [{ name: "save", inputSchema: {}, annotations: { readOnlyHint: "false" } }] },
		"tools/call": { content: [], isError: "false" },
		"resources/list": { resources: [{ name: "r", uri: false }] },
		"resources/read": { contents: [{ uri: "a", text: 7 }] },
		"prompts/list": { prompts: [{ name: "p", arguments: [{ name: "x", required: 1 }] }] },
		"prompts/get": { messages: [{ role: "assistant", content: { type: "text", text: 42 } }] },
	};
	const client = replyingClient((method) => invalid[method]);
	await client.connect();
	await expect(client.listTools()).rejects.toThrow("tools/list");
	await expect(client.callTool("save")).rejects.toThrow("tools/call");
	await expect(client.listResources()).rejects.toThrow("resources/list");
	await expect(client.readResource("a")).rejects.toThrow("resources/read");
	await expect(client.listPrompts()).rejects.toThrow("prompts/list");
	await expect(client.getPrompt("p")).rejects.toThrow("prompts/get");
	invalid["tools/call"] = { content: [{ type: "unknown" }] };
	await expect(client.callTool("save")).rejects.toThrow("tools/call");
	invalid["resources/list"] = { resources: [{ name: "a", uri: "test://one", size: "many" }] };
	await expect(client.listResources()).rejects.toThrow("resources/list");
	invalid["tools/list"] = null;
	await expect(client.listTools()).rejects.toThrow("tools/list");
	invalid["tools/list"] = { tools: [{ name: "save" }] };
	await expect(client.listTools()).rejects.toThrow("tools/list");
	invalid["tools/call"] = { content: [{ type: "text", text: "saved" }], isError: false, structuredContent: { id: 1 } };
	await expect(client.callTool("save")).resolves.toEqual(invalid["tools/call"]);
});

it("clears obsolete instructions when a server reconnects without instructions", async () => {
	const base = { protocolVersion: "1", capabilities: {}, serverInfo: { name: "test" } };
	let include = true;
	const client = replyingClient(() => (include ? { ...base, instructions: "Use the demo project." } : base));
	await client.connect();
	expect(client.instructions).toBe("Use the demo project.");
	include = false;
	await client.connect();
	expect(client.instructions).toBeUndefined();
});

it("keeps tools discoverable when optional catalogs are advertised but unsupported", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const client = new McpClient({ transport });
	cleanups.push(() => client.close());
	const methods: string[] = [];
	server.onmessage = async (message) => {
		if (!("method" in message) || message.id === undefined) return;
		const { id, method } = message;
		methods.push(method);
		if (method === "initialize") {
			await server.send({
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: "1",
					serverInfo: { name: "test" },
					capabilities: { tools: {}, resources: {}, prompts: {} },
				},
			});
		} else if (method === "tools/list") {
			await server.send({
				jsonrpc: "2.0",
				id,
				result: { tools: [{ name: "save", inputSchema: { properties: { text: { type: "string" } } } }] },
			});
		} else {
			await server.send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method unavailable" } });
		}
	};
	await client.connect();
	const { extension, resources, prompts } = await createMcpExtension(client, { prefix: "" });
	expect(methods).toEqual(["initialize", "tools/list", "resources/list", "prompts/list"]);
	expect(resources).toEqual([]);
	expect(prompts).toEqual([]);
	await expect(client.listResourceCatalog()).resolves.toEqual({ resources: [], resourceTemplates: [] });
	expect(extension.tools?.find((tool) => tool.name === "save")?.parameters).toMatchObject({
		type: "object",
		properties: { text: { type: "string" } },
	});
});

it("rejects a repeating catalog cursor before publishing partial results", async () => {
	const client = replyingClient(() => ({ tools: [], nextCursor: "same" }));
	await expect(client.listTools()).rejects.toThrow(/tools\/list.*cursor/);
});

it("leaves an active session alone when reconnect is already cancelled", async () => {
	const client = replyingClient(() => ({ protocolVersion: "1", serverInfo: { name: "connected" }, capabilities: {} }));
	await client.connect();
	await expect(client.connect({ signal: AbortSignal.abort() })).rejects.toThrow(/aborted/);
	expect(client.connected).toBe(true);
});

it("preserves opaque cursors, including an empty string, until the app finishes listing resources", async () => {
	const cursors: unknown[] = [];
	const client = replyingClient((_method, params) => {
		cursors.push(params?.cursor);
		const nextCursor = cursors.length === 1 ? "" : cursors.length === 2 ? "page / 3" : null;
		return { resources: [{ uri: `wiki:${cursors.length}`, name: "Guide" }], nextCursor };
	});
	expect((await client.listResources()).map((item) => item.uri)).toEqual(["wiki:1", "wiki:2", "wiki:3"]);
	expect(cursors).toEqual([undefined, "", "page / 3"]);
});

it("lets an application page through resources and address templates without reading the next page", async () => {
	const requests: [string, unknown][] = [];
	const first = { name: "Page", uriTemplate: "book://{book}/page/{page}" };
	const last = { name: "Index", uriTemplate: "book://{book}/index{?query}" };
	const client = replyingClient((method, params) => {
		requests.push([method, params?.cursor]);
		if (method === "resources/list") return { resources: [{ uri: "book://index", name: "Index" }], nextCursor: "" };
		return params?.cursor === undefined
			? { resourceTemplates: [first], nextCursor: "next" }
			: { resourceTemplates: [last] };
	});
	await expect(client.listResourcesPage({ cursor: "more" })).resolves.toEqual({
		items: [{ uri: "book://index", name: "Index" }],
		nextCursor: "",
	});
	await expect(client.listResourceTemplatesPage()).resolves.toEqual({ items: [first], nextCursor: "next" });
	expect(requests).toEqual([
		["resources/list", "more"],
		["resources/templates/list", undefined],
	]);
	await expect(client.listResourceTemplatesPage({ cursor: "next" })).resolves.toEqual({ items: [last] });
	await expect(client.listResourceTemplates()).resolves.toEqual([first, last]);
	await expect(client.listResourcesPage({ signal: AbortSignal.abort() })).rejects.toThrow(/abort/i);
	expect(requests).toHaveLength(5);
});

it("rejects malformed templates, duplicate empty cursors and non-text next tokens", async () => {
	const client = replyingClient((method) =>
		method === "resources/templates/list"
			? { resourceTemplates: [{ name: "Broken", uriTemplate: 1 }] }
			: method === "resources/list"
				? { resources: [], nextCursor: 0 }
				: { prompts: [], nextCursor: "" },
	);
	await expect(client.listResourceTemplates()).rejects.toThrow("resources/templates/list");
	await expect(client.listResourcesPage()).rejects.toThrow("resources/list");
	await expect(client.listPrompts()).rejects.toThrow("repeated cursor");
});

it("ends unbounded streams of distinct catalog cursors without exposing an incomplete set of tools", async () => {
	let requests = 0;
	const client = replyingClient(() => ({ tools: [], nextCursor: String(++requests) }));
	await expect(client.listTools({ signal: AbortSignal.timeout(3000) })).rejects.toThrow(/too many pages/);
	expect(requests).toBe(1024);
});

it("bounds the combined resource catalog even if each page fits into a message", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const client = new McpClient({ transport, maxCatalogBytes: 160 });
	cleanups.push(() => client.close());
	let pages = 0;
	server.onmessage = (message) => {
		if (!("method" in message) || message.id === undefined) return;
		pages++;
		void server.send({
			jsonrpc: "2.0",
			id: message.id,
			result: {
				resources: [{ name: "Large", uri: "book://guide", description: ".".repeat(45) }],
				...(pages === 1 ? { nextCursor: "second" } : {}),
			},
		});
	};
	await expect(client.listResources()).rejects.toThrow(/160 bytes/);
	expect(pages).toBe(2);
});

it("binds only included tools and preserves resource labels and empty output", async () => {
	const client = replyingClient(() => ({
		tools: [
			{ name: "hidden", inputSchema: {} },
			{ name: "allowed", inputSchema: {} },
		],
	}));
	const { extension } = await createMcpExtension(client, { name: "mcp:☀", excludeTools: ["hidden"] });
	expect(
		createRegistry([extension])
			.snapshot()
			.tools()
			.map(({ tool }) => tool.name),
	).toEqual(["mcp__server__allowed"]);
	const tool = { name: "allowed", inputSchema: {} };
	expect(mcpToolOutput(tool, { content: [{ type: "resource", resource: { uri: "", blob: "AQ==" } }] }).output).toEqual(
		[{ type: "text", text: "[resource] (binary)" }],
	);
	expect(mcpToolOutput(tool, { content: [] }).output).toEqual([{ type: "text", text: "(no output)" }]);
});

it.each(["prompts", "instructions", "blank resource"] as const)(
	"renders empty collections and binary results from a server offering %s",
	async (mode) => {
		const populated = mode === "prompts";
		const contents = populated
			? [
					{ uri: "a", blob: "AQU=" },
					{ uri: "b", blob: "BQY=", mimeType: "image/png" },
				]
			: mode === "blank resource"
				? [{ uri: "a", text: "" }]
				: [];
		const image = { type: "image", data: "A", mimeType: "image/png" };
		const messages = populated ? [{ role: "user", content: { ...image, _meta: { private: "prompt" } } }] : [];
		const client = replyingClient((method) => {
			switch (method) {
				case "initialize":
					return {
						serverInfo: { name: "docs" },
						protocolVersion: "1",
						capabilities: { prompts: {}, resources: {} },
						...(populated ? {} : { instructions: "Read the guide." }),
					};
				case "prompts/list":
					return { prompts: populated ? [{ name: "explain" }] : [] };
				case "resources/list":
					return { resources: populated ? [{ uri: "a", name: "file", size: 1, description: "Artwork" }] : [] };
				case "resources/templates/list":
					return { resourceTemplates: [] };
				case "resources/read":
					return { contents };
				case "prompts/get":
					return { messages };
				default:
					throw new Error(method);
			}
		});
		await client.connect();
		const { extension } = await createMcpExtension(client, { prefix: "" });
		const models = createModels();
		const provider = fauxProvider();
		models.setProvider(provider.provider);
		const model = provider.getModel();
		const runtime = createRuntime({ models, registry: createRegistry([extension]) });
		cleanups.push(() => runtime.close());
		let system = "";
		provider.setResponses([
			(ctx) => {
				system = getCurrentSystemPrompt(ctx.messages);
				return fauxAssistantMessage(
					[
						fauxToolCall("list_resources", {}),
						fauxToolCall("read_resource", { uri: "a" }),
						fauxToolCall("get_prompt", { name: "explain" }),
					],
					{ stopReason: "toolUse" },
				);
			},
			fauxAssistantMessage("Done."),
		]);
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const result = await chat.prompt("Read the artwork.");
		expect(system).toContain(populated ? "Available MCP prompts (get_prompt): explain" : "Read the guide.");
		const output = result.messages.filter((m) => m.role === "toolResult").map((m) => m.content);
		const text = (value: string) => [{ type: "text", text: value }];
		expect(output).toEqual(
			populated
				? [
						text("- a (file): Artwork"),
						[
							{ type: "text", text: "[resource a] (binary)" },
							{ type: "image", mimeType: "image/png", data: "BQY=" },
						],
						text(`[user] ${JSON.stringify(image)}`),
					]
				: ["No MCP resources available.", "(empty resource)", "(empty prompt)"].map(text),
		);
	},
);

it("never substitutes empty arguments for a malformed write from a custom caller", async () => {
	const calls: string[] = [];
	const client = replyingClient((method) => {
		calls.push(method);
		return method === "tools/list" ? { tools: [{ name: "publish", inputSchema: {} }] } : { content: [] };
	});
	const built = await createMcpExtension(client);
	const tool = expectPresent(built.extension.tools?.[0]);
	await expect(Reflect.apply(tool.execute, tool, [null, {}, {}])).rejects.toThrow("arguments");
	expect(calls).toEqual(["tools/list"]);
});

it("delivers complete opt-in protocol results to scripts without exposing private block metadata", async () => {
	const resource = { uri: "docs:guide", blob: "AQID", mimeType: "application/pdf", _meta: { private: "resource" } };
	const reply = {
		_meta: { private: "result" },
		content: [
			{ type: "resource", resource, _meta: { private: "block" } },
			{ type: "audio", data: "BAUG", mimeType: "audio/wav" },
		],
		structuredContent: { pages: 5 },
		isError: false,
	};
	const client = replyingClient((method) => {
		if (method === "initialize")
			return { serverInfo: { name: "Archive" }, protocolVersion: "1", capabilities: { tools: {} } };
		if (method === "tools/list")
			return { tools: [{ name: "fetch", inputSchema: {}, outputSchema: { type: "object", required: ["pages"] } }] };
		return reply;
	});
	await client.connect();
	const saved: McpOutputFile[] = [];
	const { extension } = await createMcpExtension(client, {
		prefix: "",
		nestedResults: "protocol",
		output: {
			save: async (file, signal) => {
				expect(signal).toBeInstanceOf(AbortSignal);
				saved.push(file);
				return "local/guide";
			},
		},
	});
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const runtime = createRuntime({ models, extensions: [extension, createCodemodeExtension({ models: false })] });
	cleanups.push(() => runtime.close());
	const code = `
const r = await tools.fetch({});
return [r.content[0].resource.blob, r.content[1].data, r.structuredContent.pages, r.isError, JSON.stringify(r).includes("private")].join("/");
`;
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("fetch", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done."),
	]);
	const chat = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	const response = await chat.prompt("Inspect the attachment");
	const [script, direct] = response.messages.filter((message) => message.role === "toolResult");
	expect(JSON.stringify(script?.content)).toContain("AQID/BAUG/5/false/false");
	expect(JSON.stringify(direct?.content)).toContain("application/pdf");
	expect(JSON.stringify(direct?.content)).toContain("Saved: local/guide");
	expect(saved).toHaveLength(2);
	for (const file of saved)
		expect(file).toEqual({
			kind: "binary",
			callId: expect.any(String),
			index: 0,
			uri: resource.uri,
			mimeType: resource.mimeType,
			bytes: Uint8Array.of(1, 2, 3),
		});
	expect(saved[1]?.callId).toBe(direct?.toolCallId);
	expect(JSON.stringify(direct?.content)).not.toMatch(/private|AQID|BAUG/);
});

it("rejects resource records that have no text or binary data", async () => {
	const client = replyingClient((method) =>
		method === "resources/read"
			? { contents: [{ uri: "docs:guide" }] }
			: { content: [{ type: "resource", resource: { uri: "docs:guide" } }] },
	);
	await expect(client.readResource("docs:guide")).rejects.toThrow("resources/read");
	await expect(client.callTool("guide")).rejects.toThrow("tools/call");
});

it("checks the original output schema when a nested caller requests a protocol reply", async () => {
	const schema = {
		type: "object",
		properties: { pages: { $ref: "#/$defs/Count" } },
		required: ["pages"],
		$defs: { Count: { type: "integer" } },
	};
	const replies = [
		{ content: [], structuredContent: { pages: "five" } },
		{ content: [] },
		{ content: [], structuredContent: { pages: 5 } },
		{ content: [{ type: "text", text: "Unavailable" }], isError: true },
	];
	const client = replyingClient((method) =>
		method === "tools/list" ? { tools: [{ name: "fetch", inputSchema: {}, outputSchema: schema }] } : replies.shift(),
	);
	const { extension } = await createMcpExtension(client, { nestedResults: "protocol" });
	const tool = expectPresent(extension.tools?.[0]);
	const call = () => Reflect.apply(tool.execute, tool, [{}, {}, {}]);
	await expect(call()).rejects.toThrow("output schema");
	await expect(call()).rejects.toThrow("output schema");
	await expect(call()).resolves.toMatchObject({ structuredOutput: { structuredContent: { pages: 5 } } });
	await expect(call()).resolves.toMatchObject({ isError: true, structuredOutput: { isError: true } });
});
