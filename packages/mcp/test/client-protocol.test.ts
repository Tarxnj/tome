import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRegistry, createRuntime } from "@tome/agent";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxText,
	fauxToolCall,
	getCurrentSystemPrompt,
} from "@tome/ai";
import { createToolSearchExtension } from "@tome/tools";
import { afterEach, describe, expect, it } from "vitest";
import {
	createInMemoryMcpPair,
	createMcpExtension,
	HttpMcpTransport,
	McpClient,
	McpManager,
	type JsonRpcRequest,
	type McpToolDefinition,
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

		serverTransport.onmessage = (msg) => {
			if (!("id" in msg) || !("method" in msg)) return;
			const req = msg as JsonRpcRequest;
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
				const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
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
								text: `Triage: ${String(req.params?.arguments && (req.params.arguments as Record<string, string>).issue)}`,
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
		serverTransport.onmessage = (msg) => {
			if (!("id" in msg) || !("method" in msg)) return;
			const req = msg as JsonRpcRequest;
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
			const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id?: number; method: string };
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
		const port = (server.address() as { port: number }).port;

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
		serverTransport.onmessage = (msg) => {
			if ("id" in msg && !("method" in msg)) {
				serverReplies.push(msg);
				return;
			}
			if (!("id" in msg) || !("method" in msg)) return;
			const req = msg as JsonRpcRequest;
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

function replyingClient(result: (method: string) => unknown) {
	const [transport, server] = createInMemoryMcpPair();
	server.onmessage = (message) => {
		if (!("method" in message) || message.id === undefined) return;
		void server.send({ jsonrpc: "2.0", id: message.id, result: result(message.method) });
	};
	const client = new McpClient({ transport });
	cleanups.push(() => client.close());
	return client;
}

it("does not connect to an invalid server description", async () => {
	const client = replyingClient(() => ({ protocolVersion: "1", serverInfo: { name: 3 }, capabilities: {} }));
	await expect(client.connect()).rejects.toThrow(/initialize/);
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
	expect(extension.tools?.find((tool) => tool.name === "save")?.parameters).toMatchObject({
		type: "object",
		properties: { text: { type: "string" } },
	});
});
