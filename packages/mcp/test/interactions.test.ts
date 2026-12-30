import { it, expect, onTestFinished, vi } from "vitest";
import {
	McpClient,
	HttpMcpTransport,
	MCP_STATELESS_VERSION,
	createInMemoryMcpPair,
	type JsonRpcRequest,
	type McpClientOptions,
} from "../src/client-entry.ts";

const text = { content: [{ type: "text", text: "done" }] };
const extension = "test.example/confirm";
const discovery = {
	supportedVersions: [MCP_STATELESS_VERSION],
	capabilities: { tools: {}, extensions: { [extension]: {} } },
};
const ask = {
	resultType: "input_required",
	requestState: "unreadable#%==",
	inputRequests: { a: { method: "roots/list" } },
};
const selected = { roots: [{ uri: "file:///selected" }] };
async function remote(
	reply: (request: JsonRpcRequest, headers: Headers) => unknown,
	options: Partial<McpClientOptions> = {},
) {
	const calls: JsonRpcRequest[] = [];
	const transport = new HttpMcpTransport({
		url: "https://example.test",
		fetch: async (_url, init) => {
			const request: JsonRpcRequest = JSON.parse(String(init?.body));
			calls.push(request);
			const result = request.method === "server/discover" ? discovery : reply(request, new Headers(init?.headers));
			if (result instanceof Response) return result;
			return Response.json({ jsonrpc: "2.0", id: request.id, result });
		},
	});
	const client = new McpClient({ protocol: "stateless", requestTimeoutMs: 1000, ...options, transport });
	onTestFinished(() => client.close());
	await client.connect();
	return { client, calls };
}
it("keeps a server's follow-up state private to one call and expires the answers each round", async () => {
	const fetchRoots = vi.fn(() => selected);
	const { client, calls } = await remote(
		({ params }) => {
			if (params?.name === "other") return text;
			if (!params?.requestState) return ask;
			if (params.requestState === ask.requestState) return { resultType: "input_required", requestState: "next" };
			return text;
		},
		{ inputHandlers: { "roots/list": fetchRoots }, logLevel: "info" },
	);
	const responses = await Promise.all([client.callTool("review", { title: "Only this" }), client.callTool("other")]);
	expect(responses).toEqual([text, text]);
	expect(fetchRoots).toHaveBeenCalledOnce();
	expect(new Set(calls.map((x) => x.id)).size).toBe(5);
	expect(calls[2]?.params).toMatchObject({ name: "other", arguments: {} });
	expect(calls[2]?.params).not.toHaveProperty("inputResponses");
	expect(calls[3]?.params).toMatchObject({
		name: "review",
		arguments: { title: "Only this" },
		requestState: ask.requestState,
		inputResponses: { a: selected },
	});
	expect(calls[4]?.params).not.toHaveProperty("inputResponses");
	expect(calls[4]?.params).toMatchObject({ requestState: "next", arguments: { title: "Only this" } });
	for (const request of calls)
		expect(request.params?._meta).toMatchObject({
			"io.modelcontextprotocol/clientCapabilities": { roots: {} },
			"io.modelcontextprotocol/logLevel": "info",
		});
});
it("supports interactive reads and prompts without turning raw requests into automatic replies", async () => {
	const { client, calls } = await remote(
		({ params, method }) =>
			params?.inputResponses
				? method === "resources/read"
					? { contents: [{ uri: "file:///example", text: "here" }] }
					: { messages: [] }
				: {
						resultType: "input_required",
						inputRequests: { chosen: { method: "elicitation/create", params: { message: "pick" } } },
					},
		{
			inputHandlers: {
				"elicitation/create": ({ message }) => ({ action: message === "pick" ? "decline" : "cancel" }),
			},
		},
	);
	expect(await client.getPrompt("first")).toEqual({ messages: [] });
	expect(await client.readResource("file:///example")).toHaveLength(1);
	expect(await client.request("tools/call", { name: "custom" })).toMatchObject({ resultType: "input_required" });
	expect(calls[2]?.params).toMatchObject({ inputResponses: { chosen: { action: "decline" } } });
	expect(calls[4]?.params).toMatchObject({ uri: "file:///example" });
	expect(calls).toHaveLength(6);
});
it("never reveals roots by default or invokes a handler for half of an invalid request", async () => {
	const { client, calls } = await remote(() => ask);
	await expect(client.callTool("read")).rejects.toThrow(/roots\/list/);
	expect(calls).toHaveLength(2);
	const getRoots = vi.fn(() => selected);
	const other = await remote(
		() => ({ ...ask, inputRequests: { ...ask.inputRequests, b: { method: "sampling/createMessage" } } }),
		{ inputHandlers: { "roots/list": getRoots } },
	);
	await expect(other.client.callTool("probe")).rejects.toThrow(/sampling\/createMessage/);
	expect(getRoots).not.toHaveBeenCalled();
});
it("accepts only explicitly negotiated extension results", async () => {
	const type = "test.example/confirm.step";
	const { client, calls } = await remote(
		({ params }) => (params?.requestState === "continue" ? text : { resultType: type, reference: "example" }),
		{ clientCapabilities: { extensions: { [extension]: {} } } },
	);
	await expect(client.callTool("review")).rejects.toThrow(/Unsupported.*result/);
	const respond = vi.fn(() => "continue");
	await expect(
		client.callTool("review", {}, { extensionResults: { [type]: { extension: "test.example/other", respond } } }),
	).rejects.toThrow(/Unsupported.*result/);
	expect(await client.callTool("review", {}, { extensionResults: { [type]: { extension, respond } } })).toEqual(text);
	expect(respond).toHaveBeenCalledOnce();
	expect(calls).toHaveLength(5);
});
it("aborts a pending answer when the caller stops the tool", async () => {
	const waiting = Promise.withResolvers<AbortSignal>();
	const stop = new AbortController();
	const { client, calls } = await remote(() => ask, {
		inputHandlers: {
			"roots/list": async (_, signal) => {
				waiting.resolve(signal);
				return new Promise(() => {});
			},
		},
	});
	const attempt = client.callTool("read", {}, { signal: stop.signal });
	await Promise.race([waiting.promise, attempt]);
	stop.abort();
	await expect(attempt).rejects.toThrow(/aborted/i);
	expect((await waiting.promise).aborted).toBe(true);
	expect(calls).toHaveLength(2);
});
it("stops a stateless exchange when a synchronous input handler runs past its deadline", async () => {
	let now = performance.now();
	let inputSignal: AbortSignal | undefined;
	const prompt = vi.fn(() => ({ action: "decline" }));
	const { client, calls } = await remote(
		({ params }) =>
			params?.inputResponses
				? text
				: { ...ask, inputRequests: { ...ask.inputRequests, b: { method: "elicitation/create" } } },
		{
			inputHandlers: {
				"roots/list": (_, signal) => {
					inputSignal = signal;
					now += 1001;
					return selected;
				},
				"elicitation/create": prompt,
			},
		},
	);
	const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
	try {
		await expect(client.callTool("review")).rejects.toMatchObject({ code: -32001 });
		expect(inputSignal?.aborted).toBe(true);
		expect(inputSignal?.reason).toMatchObject({ name: "TimeoutError" });
		expect(prompt).not.toHaveBeenCalled();
		expect(calls.map(({ method }) => method)).toEqual(["server/discover", "tools/call"]);
		await expect(client.callTool("review", {}, { timeoutMs: 0 })).resolves.toEqual(text);
		expect(prompt).toHaveBeenCalledOnce();
	} finally {
		clock.mockRestore();
	}
});

it("limits a server that keeps asking for more exchanges and rejects unsupported input shapes", async () => {
	const { client, calls } = await remote(({ params }) =>
		params?.name === "repeat"
			? { resultType: "input_required", requestState: "still waiting" }
			: { resultType: "input_required" },
	);
	await expect(client.callTool("repeat")).rejects.toThrow(/too many/i);
	expect(calls).toHaveLength(17);
	await expect(client.callTool("empty")).rejects.toThrow(/Invalid MCP input/);
});
it("refreshes routing after an explicit metadata mismatch and retries just once", async () => {
	const headers: string[] = [];
	const { calls, client } = await remote(({ method, id, params }, resolved) => {
		if (method === "tools/list")
			return {
				tools: [
					{
						name: "update",
						inputSchema: { type: "object", properties: { team: { type: "string", "x-mcp-header": "team" } } },
					},
				],
			};
		expect(params?.name).toBe("update");
		headers.push(resolved.get("Mcp-Param-Team") ?? "unset");
		if (headers.length === 2) return text;
		return Response.json(
			{ jsonrpc: "2.0", id, error: { code: -32020, message: "header mismatch" } },
			{ status: 400 },
		);
	});
	await expect(client.callTool("update", { team: "02" })).resolves.toEqual(text);
	await expect(client.callTool("update", { team: "03" })).rejects.toMatchObject({ code: -32020 });
	expect(calls.map((r) => r.method)).toEqual([
		"server/discover",
		"tools/call",
		"tools/list",
		"tools/call",
		"tools/call",
		"tools/list",
		"tools/call",
	]);
	expect(headers).toEqual(["unset", "02", "03", "03"]);
});
it("answers session server requests only through explicit handlers", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const observed = Promise.withResolvers<unknown>();
	let advertised: unknown;
	server.onmessage = (msg) => {
		if (msg.method === "initialize" && msg.id !== undefined) {
			advertised = msg.params?.capabilities;
			void server.send({
				jsonrpc: "2.0",
				id: msg.id,
				result: { protocolVersion: "2025-03-26", serverInfo: { name: "cli" }, capabilities: {} },
			});
		}
		if (msg.id === "identify") observed.resolve(msg);
	};
	const client = new McpClient({ transport, inputHandlers: { "roots/list": () => selected }, requestTimeoutMs: 250 });
	onTestFinished(() => client.close());
	await client.connect();
	expect(advertised).toMatchObject({ roots: {} });
	await server.send({ jsonrpc: "2.0", id: "identify", method: "roots/list" });
	await expect(observed.promise).resolves.toEqual({ jsonrpc: "2.0", id: "identify", result: selected });
});

it.each(["timeout", "close"])("stops an unanswered question on %s without submitting anything else", async (stop) => {
	const active = Promise.withResolvers<AbortSignal>();
	const { client, calls } = await remote(() => ask, {
		inputHandlers: {
			"roots/list": async (_, signal) => {
				active.resolve(signal);
				return new Promise(() => {});
			},
		},
	});
	const call = client.callTool("save", {}, { timeoutMs: stop === "timeout" ? 100 : 0 });
	const completion = expect(call).rejects.toThrow(stop === "timeout" ? /timed out/ : /closed/);
	const signal = await active.promise;
	if (stop === "close") await client.close();
	await completion;
	expect(signal.aborted).toBe(true);
	expect(calls).toHaveLength(2);
});

it("validates every requested answer before resuming a remote write", async () => {
	let result: unknown = ask;
	const reply: Record<string, unknown> = { ...selected };
	const { client, calls } = await remote(() => result, { inputHandlers: { "roots/list": () => reply } });
	for (result of [
		{ ...ask, requestState: false },
		{ ...ask, inputRequests: [] },
		{ ...ask, inputRequests: { a: 1 } },
		{ ...ask, inputRequests: { a: { method: "roots/list", params: [] } } },
		{ ...ask, inputRequests: { a: { method: "__proto__" } } },
	]) {
		await expect(client.callTool("save")).rejects.toThrow(/input/);
	}
	result = ask;
	// Test a handler written by a JavaScript consumer returning malformed data.
	Reflect.set(reply, "roots", new Set());
	await expect(client.callTool("save")).rejects.toThrow(/JSON/);
	expect(calls).toHaveLength(7);
});

it.each(["ordinary", "foreign", "unavailable", "invalid"])("does not retry %s header errors", async (kind) => {
	const { client, calls } = await remote(({ id, method }) => {
		if (method === "tools/list") return { tools: [] };
		if (kind === "invalid") return new Response("Resource missing", { status: 400 });
		return Response.json(
			{
				jsonrpc: "2.0",
				id: kind === "foreign" ? -1 : id,
				error: { code: kind === "ordinary" ? -32602 : -32020, message: "denied" },
			},
			{ status: 400 },
		);
	});
	await expect(client.callTool("send")).rejects.toThrow();
	expect(calls.filter((c) => c.method === "tools/call")).toHaveLength(1);
	expect(calls.filter((c) => c.method === "tools/list")).toHaveLength(kind === "unavailable" ? 1 : 0);
});

it("forwards only an intentional server response and never exception details or a cancelled answer", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const fail = Promise.withResolvers<unknown>();
	const pending = Promise.withResolvers<AbortSignal>();
	const close = Promise.withResolvers<AbortSignal>();
	const seen: unknown[] = [];
	server.onmessage = (msg) => {
		if (msg.method === "initialize" && msg.id !== undefined)
			void server.send({
				jsonrpc: "2.0",
				id: msg.id,
				result: { protocolVersion: "2025-03-26", serverInfo: { name: "cli" }, capabilities: {} },
			});
		else if (msg.method === undefined) {
			seen.push(msg);
			if (msg.id === "failure") fail.resolve(msg);
		}
	};
	const client = new McpClient({
		transport,
		inputHandlers: {
			"roots/list": () => {
				throw new Error("private");
			},
			"sampling/createMessage": async ({ name }, signal) => {
				(name === "cancel" ? pending : close).resolve(signal);
				return new Promise(() => {});
			},
		},
	});
	onTestFinished(() => client.close());
	await client.connect();
	await server.send({ jsonrpc: "2.0", id: "failure", method: "roots/list" });
	expect(await fail.promise).toEqual({
		jsonrpc: "2.0",
		id: "failure",
		error: { code: -32603, message: "MCP input handler failed" },
	});
	const cancel = {
		jsonrpc: "2.0",
		id: "cancel",
		method: "sampling/createMessage",
		params: { name: "cancel" },
	} as const;
	await server.send(cancel);
	await pending.promise;
	await server.send(cancel);
	await server.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: "cancel" } });
	await server.send({ ...cancel, id: "close", params: { name: "close" } });
	const signal = await close.promise;
	expect((await pending.promise).aborted).toBe(true);
	expect(signal.aborted).toBe(false);
	await client.close();
	expect(signal.aborted).toBe(true);
	expect(seen).toHaveLength(1);
});

it("rejects malformed local inputs before resuming a server operation", async () => {
	const invalid = vi.fn().mockResolvedValue(null);
	const { client, calls } = await remote(() => ask, { inputHandlers: { "roots/list": invalid } });
	await expect(client.callTool("write")).rejects.toThrow("must return an object");
	expect(calls).toHaveLength(2);
	const peer = await remote(() => ({ resultType: "confirm" }), {
		clientCapabilities: { extensions: { [extension]: {} } },
	});
	await expect(
		peer.client.callTool("write", {}, { extensionResults: { confirm: { extension, respond: invalid } } }),
	).rejects.toThrow("extension state");
	expect(peer.calls).toHaveLength(2);
});

it("routes unsupported requests before and after initialization without revealing inputs", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const replies: unknown[] = [];
	server.onmessage = (message) => {
		if (message.method === "initialize" && message.id !== undefined)
			void server.send({
				jsonrpc: "2.0",
				id: message.id,
				result: { protocolVersion: "1", serverInfo: { name: "local" }, capabilities: {} },
			});
		if (message.method === undefined) replies.push(message);
	};
	const client = new McpClient({ transport });
	onTestFinished(() => client.close());
	await server.send({ jsonrpc: "2.0", id: 1, method: "roots/list" });
	await client.connect();
	for (const requestId of [true, 21])
		await server.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId } });
	await server.send({ jsonrpc: "2.0", id: 2, method: "roots/list" });
	await expect
		.poll(() => replies)
		.toMatchObject([
			{ id: 1, error: { code: -32601 } },
			{ id: 2, error: { code: -32601 } },
		]);
});

it.each([null, { content: [null] }])("rejects invalid remote tool output %j", async (result) => {
	const { client } = await remote(() => result);
	await expect(client.callTool("echo")).rejects.toThrow("tools/call");
});

it("negotiates a custom input method and completes on the sixteenth stateless round", async () => {
	const method = "survey/pick";
	const respond = vi.fn(({ page }) => ({ page, choice: "yes" }));
	const { client, calls } = await remote(
		({ params }) => {
			const page = Number(params?.requestState ?? 0);
			if (page > 0) expect(params?.inputResponses).toEqual({ survey: { page, choice: "yes" } });
			if (page === 15) return text;
			return {
				resultType: "input_required",
				requestState: String(page + 1),
				inputRequests: { survey: { method, params: { page: page + 1 } } },
			};
		},
		{
			clientCapabilities: { extensions: { [extension]: {} } },
			inputHandlers: { custom: { [method]: { extension, respond } } },
		},
	);
	await expect(client.callTool("survey")).resolves.toEqual(text);
	expect(respond).toHaveBeenCalledTimes(15);
	expect(calls).toHaveLength(17);
});
it("declines unnegotiated methods before any answer and ignores inherited names", async () => {
	const answer = vi.fn(() => ({ ok: true }));
	let method = "survey/pick";
	const { client, calls } = await remote(() => ({ ...ask, inputRequests: { ...ask.inputRequests, b: { method } } }), {
		clientCapabilities: { extensions: { "other.test/survey": {} } },
		inputHandlers: {
			"roots/list": answer,
			custom: { "survey/pick": { extension: "other.test/survey", respond: answer } },
		},
	});
	for (method of ["survey/pick", "constructor", "toString", "__proto__"]) {
		await expect(client.callTool("survey")).rejects.toMatchObject({ code: -32601 });
	}
	expect(answer).not.toHaveBeenCalled();
	expect(calls).toHaveLength(5);
});
it("dispatches a negotiated custom request on a session connection", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const observed = Promise.withResolvers<unknown>();
	server.onmessage = (msg) => {
		if (msg.method === "initialize" && msg.id !== undefined)
			void server.send({
				jsonrpc: "2.0",
				id: msg.id,
				result: {
					protocolVersion: "2025-03-26",
					serverInfo: { name: "cli" },
					capabilities: discovery.capabilities,
				},
			});
		if (msg.id === "choose") observed.resolve(msg);
	};
	const client = new McpClient({
		transport,
		clientCapabilities: { extensions: { [extension]: {} } },
		inputHandlers: {
			custom: { "survey/pick": { extension, respond: ({ item }, signal) => ({ item, cancelled: signal.aborted }) } },
		},
	});
	onTestFinished(() => client.close());
	await client.connect();
	await server.send({ jsonrpc: "2.0", id: "choose", method: "survey/pick", params: { item: 5 } });
	await expect(observed.promise).resolves.toEqual({
		jsonrpc: "2.0",
		id: "choose",
		result: { item: 5, cancelled: false },
	});
});

it("permits a custom method on a trusted peer without declaring a protocol extension", async () => {
	const { client, calls } = await remote(
		({ params }) =>
			params?.inputResponses
				? text
				: {
						resultType: "input_required",
						inputRequests: { document: { method: "docs/current" } },
					},
		{
			inputHandlers: { custom: { "docs/current": () => ({ id: "guide" }) } },
		},
	);
	await expect(client.callTool("select")).resolves.toEqual(text);
	expect(calls.at(-1)?.params).toMatchObject({ inputResponses: { document: { id: "guide" } } });
});

it("withdraws unfinished input before a new handshake can reuse its server request ID", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const waiting = Promise.withResolvers<AbortSignal>();
	const reply = Promise.withResolvers<Record<string, unknown>>();
	const received: unknown[] = [];
	server.onmessage = (message) => {
		if (message.method === "initialize" && message.id !== undefined)
			void server.send({
				jsonrpc: "2.0",
				id: message.id,
				result: { protocolVersion: "2025-03-26", serverInfo: { name: "cli" }, capabilities: {} },
			});
		if (message.method === undefined) received.push(message.result);
	};
	const client = new McpClient({
		transport,
		inputHandlers: {
			"roots/list": (_, signal) => {
				waiting.resolve(signal);
				return reply.promise;
			},
			"elicitation/create": () => ({ action: "decline" }),
		},
	});
	onTestFinished(() => client.close());
	await client.connect();
	await server.send({ jsonrpc: "2.0", id: 7, method: "roots/list" });
	const signal = await waiting.promise;
	await client.connect();
	await server.send({ jsonrpc: "2.0", id: 7, method: "elicitation/create" });
	reply.resolve(selected);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(received).toEqual([{ action: "decline" }]);
	expect(signal.aborted).toBe(true);
});

it("ends an outstanding stateless exchange when the client reconnects", async () => {
	const waiting = Promise.withResolvers<AbortSignal>();
	const reply = Promise.withResolvers<Record<string, unknown>>();
	const { client, calls } = await remote(({ params }) => (params?.inputResponses ? text : ask), {
		inputHandlers: {
			"roots/list": (_, signal) => {
				waiting.resolve(signal);
				return reply.promise;
			},
		},
	});
	const old = client.callTool("review").catch((error: unknown) => error);
	const signal = await waiting.promise;
	await client.connect();
	reply.resolve(selected);
	expect(await old).toBeInstanceOf(Error);
	expect(signal.aborted).toBe(true);
	expect(calls.map((call) => call.method)).toEqual(["server/discover", "tools/call", "server/discover"]);
});

it("drops obsolete HTTP parameter routes when reconnecting to a stateless server", async () => {
	const routed: (string | null)[] = [];
	const { client } = await remote(({ method }, headers) => {
		if (method === "tools/list")
			return {
				tools: [
					{ name: "find", inputSchema: { properties: { scope: { type: "string", "x-mcp-header": "scope" } } } },
				],
			};
		routed.push(headers.get("mcp-param-scope"));
		return text;
	});
	await client.listTools();
	await client.callTool("find", { scope: "first" });
	await client.connect();
	await client.callTool("find", { scope: "second" });
	expect(routed).toEqual(["first", null]);
});

it("releases the old HTTP session before negotiating a replacement without stale headers", async () => {
	const observed: unknown[] = [];
	const transport = new HttpMcpTransport({
		url: "https://example.test",
		fetch: async (_url, init) => {
			const headers = new Headers(init?.headers);
			const message = JSON.parse(String(init?.body ?? "{}"));
			observed.push([
				message.method ?? init?.method,
				headers.get("mcp-session-id"),
				headers.get("mcp-protocol-version"),
			]);
			if (message.method !== "initialize") return new Response(null, { status: 204 });
			return Response.json(
				{
					jsonrpc: "2.0",
					id: message.id,
					result: { protocolVersion: "1", serverInfo: { name: "Docs" }, capabilities: {} },
				},
				{ headers: { "mcp-session-id": observed.length === 1 ? "first" : "second" } },
			);
		},
	});
	const client = new McpClient({ transport });
	onTestFinished(() => client.close());
	await client.connect();
	await client.connect();
	expect(observed).toEqual([
		["initialize", null, null],
		["notifications/initialized", "first", "1"],
		["DELETE", "first", "1"],
		["initialize", null, null],
		["notifications/initialized", "second", "1"],
	]);
	expect(client.connected).toBe(true);
});

it("stops catalog pagination when a new session opens between pages", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const client = new McpClient({ transport });
	onTestFinished(() => client.close());
	const cursors: unknown[] = [];
	const connected = Promise.withResolvers<unknown>();
	server.onmessage = async (message) => {
		if (message.id === undefined) return;
		if (message.method === "initialize")
			return server.send({
				jsonrpc: "2.0",
				id: message.id,
				result: { protocolVersion: "2025-03-26", serverInfo: { name: "Books" }, capabilities: { tools: {} } },
			});
		if (message.method === "tools/list") {
			const cursor = message.params?.cursor;
			cursors.push(cursor);
			await server.send({
				jsonrpc: "2.0",
				id: message.id,
				result: { tools: [], ...(cursor === undefined && { nextCursor: "page-two" }) },
			});
			if (cursor === undefined) connected.resolve(client.connect());
		}
	};
	await client.connect();
	const catalog = client.listTools().catch((error: unknown) => error);
	await connected.promise;
	expect(cursors).toEqual([undefined]);
	expect(await catalog).toMatchObject({ message: "MCP session replaced" });
});
