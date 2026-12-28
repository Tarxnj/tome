import { expect, it, vi } from "vitest";
import {
	McpClient,
	HttpMcpTransport,
	createInMemoryMcpPair,
	MCP_STATELESS_VERSION,
	type JsonRpcRequest,
} from "../src/client-entry.ts";
import { listChanges, subscriptionFilter } from "../src/list-changes.ts";
import { McpManager } from "../src/server-manager.ts";

const endpoint = "https://example.test/mcp";
const contents = { tools: { listChanged: true }, resources: { listChanged: false } };
const serverInfo = { name: "Test", version: "1" };
const discovery = { supportedVersions: [MCP_STATELESS_VERSION], capabilities: contents };
const ack = "notifications/subscriptions/acknowledged";
const changed = "notifications/tools/list_changed";

function changeFeed(protocol: "session" | "stateless", listenerStatus = 200) {
	let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
	const encoder = new TextEncoder();
	const send = (event: unknown) => {
		const bytes = encoder.encode(`data: ${JSON.stringify(event)}\r\n\r\n`);
		stream?.enqueue(bytes.slice(0, bytes.byteLength - 1));
		stream?.enqueue(bytes.slice(-1));
	};
	const subscriptions: { verb?: string; headers: Headers; call?: JsonRpcRequest }[] = [];
	const cancelled = vi.fn();
	let lists = 0;
	const transport = new HttpMcpTransport({
		url: endpoint,
		fetch: async (_url, init) => {
			const headers = new Headers(init?.headers);
			if (init?.method === "DELETE") return new Response(null, { status: 204 });
			const call = init?.body ? JSON.parse(String(init.body)) : undefined;
			if (init?.method === "GET" || call?.method === "subscriptions/listen") {
				subscriptions.push({ verb: init?.method ?? "", headers, call });
				if (listenerStatus !== 200) return new Response(null, { status: listenerStatus });
				return new Response(
					new ReadableStream<Uint8Array>({
						start(controller) {
							stream = controller;
						},
						cancel: cancelled,
					}),
					{ headers: { "content-type": "text/event-stream; charset=utf-8" } },
				);
			}
			if (call.id === undefined) return new Response(null, { status: 202 });
			const result =
				call.method === "initialize"
					? { serverInfo, protocolVersion: "2025-11-25", capabilities: contents }
					: call.method === "server/discover"
						? discovery
						: call.method === "tools/list"
							? {
									tools: Array.from({ length: ++lists }, (_, index) => ({
										name: `item${index}`,
										inputSchema: { type: "object" },
									})),
								}
							: call.method === "resources/list"
								? { resources: [] }
								: {};
			return Response.json(
				{ jsonrpc: "2.0", id: call.id, result },
				{ headers: protocol === "session" ? { "mcp-session-id": "abc" } : {} },
			);
		},
	});
	function emit(method: string, id = subscriptions.at(-1)?.call?.id) {
		send({
			jsonrpc: "2.0",
			method,
			params: {
				...(id === undefined ? {} : { _meta: { "io.modelcontextprotocol/subscriptionId": id } }),
				...(method === ack ? { notifications: { toolsListChanged: true } } : {}),
			},
		});
	}
	return { transport, subscriptions, cancelled, emit, send, interrupt: () => stream?.close() };
}

it.each(["session", "stateless"] as const)(
	"reopens a dropped %s subscription and reconciles missed changes",
	async (protocol) => {
		const { transport, subscriptions, interrupt, emit } = changeFeed(protocol);
		const manager = new McpManager();
		try {
			await manager.addServer({ id: "docs", transport, protocol });
			if (protocol === "stateless") emit(ack);
			interrupt();
			await vi.waitFor(() => expect(subscriptions).toHaveLength(2), { timeout: 2200 });
			if (protocol === "stateless") {
				expect(subscriptions[1]?.call?.id).not.toBe(subscriptions[0]?.call?.id);
				emit(ack);
			}
			await vi.waitFor(() => expect(manager.listServers()[0]?.toolCount).toBe(2));
			emit(changed);
			await vi.waitFor(() => expect(manager.listServers()[0]?.toolCount).toBe(3));
		} finally {
			await manager.close();
		}
	},
);

it("resumes a tool response by event ID and never posts the action again", async () => {
	const requests: { method: string | undefined; headers: Headers }[] = [];
	const transport = new HttpMcpTransport({
		url: endpoint,
		fetch: async (_url, init) => {
			requests.push({ method: init?.method, headers: new Headers(init?.headers) });
			if (init?.method === "DELETE") return new Response(null, { status: 204 });
			const headers = { "content-type": "text/event-stream", "mcp-session-id": "a1" };
			return new Response(
				init?.method === "POST"
					? "id: p-1\nretry: 20\ndata:\n\n"
					: 'id: p-2\r\ndata: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"Saved."}]}}\r\n\r\n',
				{ headers },
			);
		},
	});
	const client = new McpClient({ transport, requestTimeoutMs: 1500 });
	try {
		expect((await client.callTool("publish")).content).toEqual([{ type: "text", text: "Saved." }]);
		expect(requests.map(({ method }) => method)).toEqual(["POST", "GET"]);
		expect(requests[1]?.headers.get("last-event-id")).toBe("p-1");
		expect(requests[1]?.headers.get("mcp-session-id")).toBe("a1");
	} finally {
		await client.close();
	}
});

it.each(["session", "stateless"] as const)(
	"refreshes tools over %s HTTP without a user request and stops when removed",
	async (protocol) => {
		const { transport, subscriptions, cancelled, emit } = changeFeed(protocol);
		const errors: unknown[] = [];
		const manager = new McpManager({ onError: (_, error) => errors.push(error) });
		try {
			await manager.addServer({ id: "work", transport, protocol });
			expect(manager.listServers()[0]?.toolCount).toBe(1);
			expect(subscriptions).toHaveLength(1);
			const watch = subscriptions.at(-1);
			if (protocol === "stateless") {
				expect(watch?.verb).toBe("POST");
				expect(watch?.call?.params?.notifications).toEqual({ toolsListChanged: true });
				expect(watch?.headers.get("mcp-method")).toBe("subscriptions/listen");
				emit(changed);
				emit(ack, 999);
				emit(changed, 999);
				emit(ack);
				emit("notifications/prompts/list_changed");
			} else {
				expect(watch?.verb).toBe("GET");
				expect(watch?.headers.get("mcp-session-id")).toBe("abc");
				expect(watch?.headers.get("mcp-protocol-version")).toBe("2025-11-25");
			}
			emit(changed);
			await vi.waitFor(() => expect(manager.listServers()[0]?.toolCount).toBe(2));
			expect(errors).toEqual([]);
		} finally {
			await manager.close();
		}
		await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce());
	},
);

it("stops a shared stream only after the final listener leaves and reopens on demand", async () => {
	const { transport, subscriptions, cancelled, emit } = changeFeed("stateless");
	const client = new McpClient({ transport, protocol: "stateless" });
	try {
		await client.connect();
		expect(subscriptions).toHaveLength(0);
		const off = client.onNotification(() => {});
		const next = vi.fn();
		const remove = client.onNotification(next);
		await vi.waitFor(() => expect(subscriptions).toHaveLength(1));
		off();
		expect(cancelled).not.toHaveBeenCalled();
		emit(ack);
		emit(changed);
		await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
		remove();
		await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce());
		client.onNotification(next);
		await vi.waitFor(() => expect(subscriptions).toHaveLength(2));
		emit(ack);
		emit(changed, subscriptions[0]?.call?.id);
		emit(changed);
		await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(2));
	} finally {
		await client.close();
	}
});

it("does not open a background stream without auto reload and accepts unsupported session event streams", async () => {
	const { transport, subscriptions } = changeFeed("session", 405);
	const errors: unknown[] = [];
	const manager = new McpManager({ onError: (_, error) => errors.push(error) });
	try {
		await manager.addServer({ id: "work", transport, autoHotReload: false });
		expect(subscriptions).toHaveLength(0);
		await manager.addServer({ id: "work", transport });
		expect(subscriptions).toHaveLength(1);
		expect(manager.listServers()[0]?.connected).toBe(true);
		expect(errors).toEqual([]);
	} finally {
		await manager.close();
	}
});

it("cancels a message subscription by its own ID, leaving ordinary calls available", async () => {
	const [wire, other] = createInMemoryMcpPair();
	const calls: JsonRpcRequest[] = [];
	const cancellations: unknown[] = [];
	other.onmessage = (message) => {
		if (message.method === "notifications/cancelled") cancellations.push(message.params?.requestId);
		if (message.id === undefined || message.method === undefined) return;
		calls.push(message);
		if (message.method === "server/discover") void other.send({ id: message.id, jsonrpc: "2.0", result: discovery });
	};
	const client = new McpClient({ transport: wire, protocol: "stateless" });
	const remove = client.onNotification(() => {});
	await client.connect();
	await vi.waitFor(() => expect(calls[1]?.method).toBe("subscriptions/listen"));
	remove();
	await client.ping();
	expect(cancellations).toEqual([calls[1]?.id]);
	await client.close();
});

it("ends a completed stateless subscription and does not reconnect it as an interrupted stream", async () => {
	const [wire, other] = createInMemoryMcpPair();
	let listens = 0;
	other.onmessage = (message) => {
		if (message.id === undefined || !message.method) return;
		if (message.method === "subscriptions/listen") listens++;
		void other.send({
			jsonrpc: "2.0",
			id: message.id,
			result: message.method === "server/discover" ? discovery : {},
		});
	};
	const onError = vi.fn();
	const client = new McpClient({ transport: wire, protocol: "stateless", onError });
	try {
		await client.connect();
		client.onNotification(vi.fn());
		await new Promise((resolve) => setImmediate(resolve));
		expect(listens).toBe(1);
		expect(onError).not.toHaveBeenCalled();
		client.onNotification(vi.fn());
		await vi.waitFor(() => expect(listens).toBe(2));
	} finally {
		await client.close();
	}
});

it.each([401, 404])(
	"stops a refused event feed (%d) without blindly reconnecting or repeating actions",
	async (status) => {
		const { transport, subscriptions } = changeFeed("session", status);
		const onError = vi.fn();
		const client = new McpClient({ transport, onError });
		try {
			await client.connect();
			client.onNotification(vi.fn());
			await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: status })));
			expect(subscriptions).toHaveLength(1);
			expect(client.connected).toBe(status !== 404);
		} finally {
			await client.close();
		}
	},
);

it("keeps each catalog observer independent and discards queued work on unsubscribe", async () => {
	const { transport, emit, cancelled } = changeFeed("session");
	const errors: unknown[] = [];
	const client = new McpClient({ transport, onError: (e) => errors.push(e) });
	const first = Promise.withResolvers<void>();
	const done = Promise.withResolvers<void>();
	const groups: string[][] = [];
	try {
		await client.connect();
		const off = client.onListChange(async (names) => {
			groups.push([...names].sort());
			if (groups.length === 1) {
				await first.promise;
				throw new Error("observer failed");
			}
			await done.promise;
		});
		const raw: string[] = [];
		const unsubscribe = client.onNotification(({ method }) => {
			raw.push(method);
		});
		emit("unrelated");
		emit(changed);
		emit("notifications/prompts/list_changed");
		emit("notifications/resources/list_changed");
		emit(changed);
		await vi.waitFor(() => expect(raw).toHaveLength(5));
		first.resolve();
		await vi.waitFor(() => expect(groups).toEqual([["tools"], ["prompts", "resources", "tools"]]));
		expect(errors).toMatchObject([{ message: "observer failed" }]);
		emit(changed);
		await vi.waitFor(() => expect(raw).toHaveLength(6));
		off();
		done.resolve();
		expect(cancelled).not.toHaveBeenCalled();
		unsubscribe();
		await vi.waitFor(() => expect(cancelled).toHaveBeenCalled());
		expect(groups).toHaveLength(2);
	} finally {
		first.resolve();
		done.resolve();
		await client.close();
	}
});

it("never enables catalog changes without an accepted subscription", () => {
	const subscribed = listChanges({ prompts: { listChanged: true }, resources: { listChanged: true } });
	expect(subscribed).toEqual({ promptsListChanged: true, resourcesListChanged: true });
	const resume = vi.fn();
	for (const notifications of [undefined, { toolsListChanged: true }]) {
		const accepts = subscriptionFilter(9, subscribed, resume);
		const _meta = { "io.modelcontextprotocol/subscriptionId": 9 };
		for (const method of [ack, changed]) expect(accepts({ jsonrpc: "2.0", method })).toBe(false);
		expect(accepts({ jsonrpc: "2.0", method: "notifications/progress" })).toBe(true);
		expect(accepts({ jsonrpc: "2.0", method: ack, params: { _meta, notifications } })).toBe(false);
		expect(accepts({ jsonrpc: "2.0", method: "notifications/prompts/list_changed", params: { _meta } })).toBe(false);
	}
	expect(resume).not.toHaveBeenCalled();
});

it("reconciles only current observers after reconnect", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const callbacks: (() => void)[] = [];
	const client = new McpClient({
		transport: Object.assign(transport, {
			async listen(_signal: AbortSignal, onResume: () => void) {
				callbacks.push(onResume);
				await new Promise<void>((resolve) => _signal.addEventListener("abort", () => resolve(), { once: true }));
			},
		}),
	});
	server.onmessage = (msg) => {
		if (msg.method === "initialize" && msg.id !== undefined)
			void server.send({
				jsonrpc: "2.0",
				id: msg.id,
				result: { protocolVersion: "1", serverInfo, capabilities: contents },
			});
	};
	try {
		await client.connect();
		const off = client.onNotification(vi.fn());
		const resume = vi.fn();
		const unsubscribe = client.onNotification(vi.fn(), resume);
		callbacks[0]?.();
		expect(resume).toHaveBeenCalledOnce();
		off();
		unsubscribe();
		client.onNotification(vi.fn(), resume);
		callbacks[0]?.();
		expect(resume).toHaveBeenCalledOnce();
		callbacks[1]?.();
		expect(resume).toHaveBeenCalledTimes(2);
	} finally {
		await client.close();
	}
});

it.each(["session", "auto", "stateless"] as const)("validates negotiation for a %s connection", async (protocol) => {
	const [transport, server] = createInMemoryMcpPair();
	server.onmessage = async (msg) => {
		if (msg.id === undefined) return;
		const result =
			msg.method === "initialize"
				? { protocolVersion: MCP_STATELESS_VERSION, serverInfo, capabilities: {} }
				: { _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } };
		await server.send({ jsonrpc: "2.0", id: msg.id, result });
		if (protocol === "stateless") await server.close();
	};
	const client = new McpClient({ transport, protocol });
	try {
		if (protocol === "session") await expect(client.connect()).rejects.toThrow("Expected a session-based");
		if (protocol === "stateless") await expect(client.connect()).rejects.toThrow("closed during initialization");
		if (protocol === "auto") await expect(client.connect()).resolves.toMatchObject({ serverInfo, capabilities: {} });
	} finally {
		await client.close();
	}
});

it("rejects bad logging capabilities in discovery", async () => {
	const transport = new HttpMcpTransport({
		url: endpoint,
		fetch: async () =>
			Response.json({ jsonrpc: "2.0", id: 1, result: { ...discovery, capabilities: { logging: false } } }),
	});
	await expect(new McpClient({ transport, protocol: "stateless" }).connect()).rejects.toThrow("Invalid MCP discovery");
});
