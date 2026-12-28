import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
	HttpMcpTransport,
	InMemoryMcpTransport,
	McpClient,
	createInMemoryMcpPair,
	type McpTransport,
} from "../src/index.ts";
import { StdioMcpTransport } from "../src/stdio.ts";

const ping = { jsonrpc: "2.0", id: 1, method: "ping" } as const;
const url = "https://example.invalid/mcp";
const notification = { jsonrpc: "2.0", method: "notifications/initialized" } as const;

it.each(["application/json", "text/event-stream"])(
	"bounds each %s message in UTF-8 bytes and releases an oversized stream",
	async (type) => {
		const event = type !== "application/json";
		const message = JSON.stringify({ jsonrpc: "2.0", id: 1, result: "界".repeat(10) });
		const frame = (s: string) => (event ? `data: ${s}\n\n` : s);
		const maxMessageBytes = Buffer.byteLength(frame(message));
		const encoded = new TextEncoder().encode(frame(message.replace("界", "界界")));
		let cancelled = false;
		let first = true;
		const transport = new HttpMcpTransport({
			url,
			maxMessageBytes,
			fetch: async () => {
				const headers = { "content-type": type };
				if (first) {
					first = false;
					return new Response(
						new ReadableStream({
							start(controller) {
								controller.enqueue(encoded.slice(0, 38));
								controller.enqueue(encoded.slice(38));
								controller.enqueue(encoded);
							},
							cancel() {
								cancelled = true;
							},
						}),
						{ headers },
					);
				}
				const before = event ? `data: {"jsonrpc":"2.0","method":"notifications/ready"}\n\n` : "";
				return new Response(before + frame(message.replace('"id":1', '"id":2')), { headers });
			},
		});
		const client = new McpClient({ transport, requestTimeoutMs: 300 });
		try {
			await expect(client.request("read")).rejects.toThrow(/message.*(bytes|limit)/i);
			expect(cancelled).toBe(true);
			await expect(client.request("read")).resolves.toBe("界".repeat(10));
		} finally {
			await client.close();
		}
	},
);

it.each([false, true, undefined])("isolates the Windows MCP search path, explicit Path: %s", async (explicit) => {
	const platform = Object.getOwnPropertyDescriptor(process, "platform");
	if (!platform) throw new Error("Missing platform");
	const code = `console.log(JSON.stringify({jsonrpc:"2.0",id:1,result:process.env.PATH??process.env.Path??null}))`;
	let local: StdioMcpTransport;
	try {
		Object.defineProperty(process, "platform", { value: "win32" });
		local = new StdioMcpTransport({
			command: process.execPath,
			args: ["-e", code],
			...(explicit === undefined ? {} : { env: explicit ? { Path: "chosen" } : {} }),
			inheritEnv: false,
		});
	} finally {
		Object.defineProperty(process, "platform", platform);
	}
	const messages: unknown[] = [];
	const done = Promise.withResolvers<void>();
	local.onmessage = (message) => messages.push(message);
	local.onclose = done.resolve;
	try {
		await local.start();
		await done.promise;
		expect(messages).toEqual([{ jsonrpc: "2.0", id: 1, result: explicit ? "chosen" : "" }]);
	} finally {
		await local.close();
	}
});

it("bounds undelimited process output and lets a caller replace inherited environment variables", async () => {
	const code = `console.log(JSON.stringify({jsonrpc:"2.0",id:1,result:[process.env.TOME_ONLY,process.env.PATH||null,process.env.TOME_PARENT_ONLY??null]}));process.stdout.write("界".repeat(70));process.stdin.resume()`;
	const local = new StdioMcpTransport({
		command: process.execPath,
		args: ["-e", code],
		env: { TOME_ONLY: "local" },
		inheritEnv: false,
		maxMessageBytes: 120,
	});
	const errors: string[] = [];
	const messages: unknown[] = [];
	const done = Promise.withResolvers<void>();
	local.onmessage = (message) => messages.push(message);
	local.onclose = done.resolve;
	local.onerror = (error) => errors.push(error.message);
	vi.stubEnv("TOME_PARENT_ONLY", "private");
	try {
		await local.start();
		await expect.poll(() => errors.length, { timeout: 1500 }).toBe(1);
		await done.promise;
		expect(messages).toEqual([{ jsonrpc: "2.0", id: 1, result: ["local", null, null] }]);
		expect(errors[0]).toMatch(/message.*(bytes|limit)/i);
	} finally {
		vi.unstubAllEnvs();
		await local.close();
	}
});

it.each([0, -1, 0.5, Infinity, NaN])("rejects an invalid message size of %s before connecting", (maxMessageBytes) => {
	expect(() => new HttpMcpTransport({ url, maxMessageBytes })).toThrow(/maxMessageBytes/);
	expect(() => new StdioMcpTransport({ command: process.execPath, maxMessageBytes })).toThrow(/maxMessageBytes/);
});

it("ignores a pending response from a previous connection after reopening", async () => {
	const old = Promise.withResolvers<Response>();
	const transport = new HttpMcpTransport({ url, fetch: async () => old.promise });
	const received: unknown[] = [];
	transport.onmessage = (msg) => received.push(msg);
	await transport.start();
	const operation = transport.send(ping);
	await transport.close();
	await transport.start();
	old.resolve(Response.json({ jsonrpc: "2.0", id: 1, result: {} }, { headers: { "mcp-session-id": "old" } }));
	await operation;
	expect(transport.sessionId).toBeUndefined();
	expect(received).toEqual([]);
	await transport.close();
});

it("accepts batches, filters unrelated responses and rejects HTTP failures", async () => {
	const responses = [
		new Response('data: [{"jsonrpc":"2.0","id":1,"result":"café"},null]', {
			headers: { "content-type": "text/event-stream" },
		}),
		Response.json([
			null,
			{ id: 2, result: "invalid envelope" },
			{ jsonrpc: "2.0", id: {}, result: "invalid id" },
			{ jsonrpc: "2.0", id: 2, error: { code: 400 } },
			{ jsonrpc: "2.0", id: 2, result: null, error: { code: 42, message: "ambiguous" } },
			{ jsonrpc: "2.0", method: "ping", params: [] },
			{ jsonrpc: "2.0", id: 2, result: "ok" },
			{ jsonrpc: "2.0", id: "3", result: null },
			{ jsonrpc: "2.0", id: 0, error: { code: -32000, message: "busy" } },
			{ jsonrpc: "2.0", method: "notifications/initialized" },
		]),
		new Response("busy", { status: 503 }),
		new Response(
			new ReadableStream({
				start(controller) {
					controller.error(new Error("Connection interrupted"));
				},
			}),
			{ status: 502, statusText: "Bad gateway" },
		),
	];
	const transport = new HttpMcpTransport({ url, fetch: async () => responses.shift() ?? Response.error() });
	const received: unknown[] = [];
	transport.onmessage = (msg) => received.push(msg);
	await transport.start();
	await transport.send(ping);
	await transport.send({ ...ping, id: 2 });
	expect(received).toEqual([
		{ jsonrpc: "2.0", id: 1, result: "café" },
		{ jsonrpc: "2.0", id: 2, result: "ok" },
		{ jsonrpc: "2.0", method: "notifications/initialized" },
	]);
	await expect(transport.send(ping)).rejects.toMatchObject({ code: 503 });
	await expect(transport.send(ping)).rejects.toMatchObject({
		code: 502,
		message: "MCP HTTP request failed (502): Bad gateway",
	});
	await transport.close();
});

it("settles pending operations on timeout, transport failure and disconnect", async () => {
	const [transport] = createInMemoryMcpPair();
	const errors: unknown[] = [];
	const client = new McpClient({ transport, onError: (e) => errors.push(e) });
	await expect(client.ping({ signal: AbortSignal.abort() })).rejects.toThrow(/aborted/);
	await expect(client.request("ping", {}, { timeoutMs: 10 })).rejects.toMatchObject({ code: -32001 });
	const failed = client.ping();
	const fault = new Error("link failed");
	transport.onerror?.(fault);
	await expect(failed).rejects.toBe(fault);
	transport.onerror?.(fault);
	expect(errors).toEqual([fault]);
	const disconnected = client.ping();
	transport.onclose?.();
	await expect(disconnected).rejects.toThrow(/closed/);
	const last = client.ping();
	const check = expect(last).rejects.toThrow(/closed/);
	await client.close();
	await check;
});

it("reports a missing command and rejects writes to an exited server", async () => {
	const unavailable = new StdioMcpTransport({ command: "tome-missing-mcp-fixture-6516" });
	await expect(unavailable.start()).rejects.toThrow(/spawn/);
	const stopped = Promise.withResolvers<void>();
	const child = new StdioMcpTransport({
		command: process.execPath,
		args: ["-e", "process.stderr.write('prefix 1234')"],
		stderrLimitChars: 4,
	});
	child.onclose = stopped.resolve;
	await child.start();
	await stopped.promise;
	expect(child.stderr).toEqual("1234");
	await expect(child.send(ping)).rejects.toThrow(/not connected/);
});

it.each([204, 503])("isolates an old session deletion with status %i from the replacement session", async (status) => {
	const removed = Promise.withResolvers<Response>();
	const sent: Headers[] = [];
	const failures: Error[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			if (init?.method === "DELETE") return removed.promise;
			sent.push(new Headers(init?.headers));
			return Response.json(
				{ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26" } },
				{ headers: { "mcp-session-id": String(sent.length) } },
			);
		},
	});
	transport.onerror = (error) => failures.push(error);
	let closes = 0;
	transport.onclose = () => {
		closes++;
	};
	const start = { ...ping, method: "initialize" };
	await transport.start();
	await transport.send(start);
	const cleanup = transport.close();
	await transport.start();
	await transport.send(start);
	removed.resolve(new Response(null, { status }));
	await cleanup;
	await transport.send(ping);
	expect(sent[1]?.has("mcp-protocol-version")).toBe(false);
	expect(sent[2]?.get("mcp-protocol-version")).toBe("2025-03-26");
	expect(sent[2]?.get("mcp-session-id")).toBe("2");
	expect(closes).toBe(0);
	expect(failures).toEqual([]);
	await transport.close();
	expect(closes).toBe(1);
});

it("keeps a reopened stdio connection alive when the old process finishes closing", async () => {
	const transport = new StdioMcpTransport({
		command: process.execPath,
		args: ["-e", "process.stdin.pipe(process.stdout);setTimeout(()=>process.exit(),5000).unref()"],
	});
	const received = Promise.withResolvers<unknown>();
	transport.onmessage = received.resolve;
	let closed = 0;
	transport.onclose = () => {
		closed++;
	};
	await transport.start();
	try {
		const closing = transport.close();
		await transport.start();
		await closing;
		expect(closed).toBe(0);
		await transport.send(ping);
		expect(await received.promise).toEqual(ping);
	} finally {
		await transport.close();
	}
	expect(closed).toBe(1);
});

it("discards stderr when disabled and accepts valid frames after malformed output", async () => {
	const transport = new StdioMcpTransport({
		command: process.execPath,
		args: [
			"-e",
			`process.stderr.write("debug details");console.log("bad JSON");console.log('{"jsonrpc":"2.0","id":3,"method":false}');console.log('${JSON.stringify(ping)}')`,
		],
		stderrLimitChars: 0,
	});
	const closed = Promise.withResolvers<void>();
	const faults: string[] = [];
	const received: unknown[] = [];
	transport.onmessage = (message) => received.push(message);
	transport.onerror = (err) => faults.push(err.message);
	transport.onclose = closed.resolve;
	await transport.start();
	await closed.promise;
	expect(received).toEqual([ping]);
	expect(faults).toEqual([expect.stringContaining("Invalid JSON"), expect.stringContaining("non-JSON")]);
	expect(transport.stderr).toBe("");
});

it.each([-1, 0.5, Infinity, NaN])("declines an invalid stderr retention limit of %s", (stderrLimitChars) => {
	expect(() => new StdioMcpTransport({ command: process.execPath, stderrLimitChars })).toThrow(/stderrLimitChars/);
});

it.skipIf(process.platform === "win32")("shuts down a server that ignores the termination signal", async () => {
	const transport = new StdioMcpTransport({
		command: process.execPath,
		args: [
			"-e",
			`process.on("SIGTERM",()=>{});setTimeout(()=>process.exit(1),10000);console.log('${JSON.stringify(ping)}')`,
		],
	});
	const ready = Promise.withResolvers<unknown>();
	transport.onmessage = ready.resolve;
	let closes = 0;
	transport.onclose = () => {
		closes++;
	};
	try {
		await transport.start();
		await ready.promise;
	} finally {
		await transport.close();
	}
	expect(closes).toBe(1);
	await expect(transport.send(ping)).rejects.toThrow(/not connected/);
});

it.each([
	["disconnect", "text/event-stream"],
	["cancel", "text/event-stream"],
	["disconnect", "application/json"],
	["cancel", "application/json"],
])("releases a pending read on %s even with a custom fetch for %s", async (action, contentType) => {
	const subscribed = Promise.withResolvers<void>();
	let cancellations = 0;
	const stream = new ReadableStream<Uint8Array>(
		{
			pull() {
				subscribed.resolve();
			},
			cancel() {
				cancellations++;
			},
		},
		{ highWaterMark: 0 },
	);
	const transport = new HttpMcpTransport({
		url,
		timeoutMs: 0,
		fetch: async () => new Response(stream, { headers: { "content-type": contentType } }),
	});
	const scope = new AbortController();
	await transport.start();
	const operation = transport.send(ping, { signal: scope.signal });
	await subscribed.promise;
	if (action === "disconnect") await transport.close();
	else scope.abort();
	expect(cancellations).toBe(1);
	await operation;
	expect(stream.locked).toBe(false);
	await transport.close();
	expect(cancellations).toBe(1);
});

it.each(["application/json", "text/event-stream"])(
	"settles requests for %s when only the transport deadline expires",
	async (contentType) => {
		const cancelled = Promise.withResolvers<void>();
		const transport = new HttpMcpTransport({
			url,
			timeoutMs: 20,
			fetch: async () =>
				new Response(new ReadableStream({ cancel: () => cancelled.resolve() }), {
					headers: { "content-type": contentType },
				}),
		});
		const client = new McpClient({ transport, requestTimeoutMs: 0 });
		const outcome = client.ping().catch((error: unknown) => error);
		try {
			await cancelled.promise;
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(await Promise.race([outcome, "waiting"])).toMatchObject({ code: -32001 });
		} finally {
			await client.close();
			await outcome;
		}
	},
);

it("cleans up a custom transport that throws before returning a promise", async () => {
	const [transport] = createInMemoryMcpPair();
	const seen: unknown[] = [];
	transport.send = (message) => {
		seen.push(message);
		throw new Error("Write refused");
	};
	const client = new McpClient({ transport });
	const controller = new AbortController();
	try {
		await expect(client.ping({ signal: controller.signal })).rejects.toThrow("Write refused");
		controller.abort();
		expect(seen).toHaveLength(1);
	} finally {
		await client.close();
	}
});

it.each([NaN, -1, 0.1, Infinity, 2_147_483_648])(
	"rejects an invalid MCP deadline of %s before sending",
	async (timeoutMs) => {
		const [transport] = createInMemoryMcpPair();
		expect(() => new HttpMcpTransport({ url, timeoutMs })).toThrow(/timeout/i);
		expect(() => new McpClient({ transport, requestTimeoutMs: timeoutMs })).toThrow(/timeout/i);
		const client = new McpClient({ transport });
		try {
			await expect(client.request("ping", {}, { timeoutMs })).rejects.toThrow(/timeout/i);
		} finally {
			await client.close();
		}
	},
);

it("stops a timed-out HTTP tool stream and tells the server which request ended", async () => {
	const received: unknown[] = [];
	let cancelled = false;
	const transport = new HttpMcpTransport({
		url,
		timeoutMs: 0,
		fetch: async (_url, init) => {
			if (typeof init?.body !== "string") throw new Error("Missing request");
			received.push(JSON.parse(init.body));
			if (received.length > 1) return new Response(null, { status: 202 });
			const stream = new ReadableStream({
				cancel() {
					cancelled = true;
				},
			});
			return new Response(stream, { headers: { "content-type": "text/event-stream" } });
		},
	});
	const client = new McpClient({ transport, requestTimeoutMs: 25 });
	try {
		await expect(client.callTool("slow")).rejects.toMatchObject({ code: -32001 });
		expect(cancelled).toBe(true);
		expect(received).toMatchObject([
			{ method: "tools/call", id: 1 },
			{ method: "notifications/cancelled", params: { requestId: 1 } },
		]);
	} finally {
		await client.close();
	}
});

it("cancels a stream that fails before it can deliver a complete event", async () => {
	let cancelled = false;
	const stream = new ReadableStream({
		start(controller) {
			controller.enqueue(new TextEncoder().encode("data: {\n\n"));
		},
		cancel() {
			cancelled = true;
		},
	});
	const transport = new HttpMcpTransport({
		url,
		fetch: async () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
	});
	await expect(transport.send(ping)).rejects.toThrow(SyntaxError);
	expect(cancelled).toBe(true);
	await transport.close();
});

it("does not send a cancellation notification for a stopped handshake", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const client = new McpClient({ transport });
	const controller = new AbortController();
	const messages: unknown[] = [];
	server.onmessage = (message) => {
		messages.push(message);
		controller.abort();
	};
	await expect(client.connect({ signal: controller.signal })).rejects.toThrow(/aborted/);
	expect(messages).toMatchObject([{ method: "initialize" }]);
});

it.each(["close", "cancel"])("rejects a handshake interrupted during acknowledgment by %s", async (action) => {
	const [transport, server] = createInMemoryMcpPair();
	const client = new McpClient({ transport });
	const controller = new AbortController();
	server.onmessage = (message) => {
		if (message.method === "initialize") {
			void server.send({
				jsonrpc: "2.0",
				id: 1,
				result: { protocolVersion: "1", capabilities: {}, serverInfo: { name: "test" } },
			});
		} else if (action === "close") void server.close();
		else controller.abort();
	};
	await expect(client.connect({ signal: controller.signal })).rejects.toThrow(
		action === "close" ? /closed/ : /aborted/,
	);
	expect(client.connected).toBe(false);
});

it("withdraws an expired HTTP session, never replays the failed call and reopens without stale headers", async () => {
	const requests: Headers[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_url, init) => {
			requests.push(new Headers(init?.headers));
			if (requests.length === 3) return new Response("gone", { status: 404 });
			if (requests.length !== 1 && requests.length !== 4) return new Response(null, { status: 204 });
			return Response.json(
				{
					jsonrpc: "2.0",
					id: requests.length === 1 ? 1 : 3,
					result: { protocolVersion: "1", serverInfo: { name: "test" }, capabilities: {} },
				},
				{ headers: { "mcp-session-id": requests.length === 1 ? "first" : "second" } },
			);
		},
	});
	const client = new McpClient({ transport });
	try {
		await client.connect();
		await expect(client.callTool("write")).rejects.toMatchObject({ code: 404 });
		expect(requests).toHaveLength(3);
		expect(client.connected).toBe(false);
		expect(transport.sessionId).toBeUndefined();
		await client.connect();
		expect(requests[3]?.has("mcp-session-id")).toBe(false);
		expect(requests[3]?.has("mcp-protocol-version")).toBe(false);
		expect(transport.sessionId).toBe("second");
	} finally {
		await client.close();
	}
});

it("releases an HTTP error body once the diagnostic is complete", async () => {
	let reads = 0;
	let cancelled = false;
	const body = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				reads++;
				if (reads === 1) controller.enqueue(new TextEncoder().encode("x".repeat(320)));
				else controller.close();
			},
			cancel() {
				cancelled = true;
			},
		},
		{ highWaterMark: 0 },
	);
	const transport = new HttpMcpTransport({ url, fetch: async () => new Response(body, { status: 503 }) });
	try {
		await expect(transport.send(ping)).rejects.toMatchObject({
			message: `MCP HTTP request failed (503): ${"x".repeat(300)}`,
		});
		expect(reads).toBe(1);
		expect(cancelled).toBe(true);
		expect(body.locked).toBe(false);
	} finally {
		await transport.close();
	}
});

it("finishes closing even when a session deletion ignores its deadline", async () => {
	const response = Promise.withResolvers<Response>();
	const elapsed = Promise.withResolvers<void>();
	const errors: Error[] = [];
	const transport = new HttpMcpTransport({
		url,
		timeoutMs: 20,
		fetch: async (_url, options) => {
			if (options?.method !== "DELETE")
				return new Response(null, { status: 202, headers: { "mcp-session-id": "old" } });
			options.signal?.addEventListener("abort", () => elapsed.resolve(), { once: true });
			return response.promise;
		},
	});
	transport.onerror = (error) => errors.push(error);
	await transport.send(notification);
	const close = transport.close().then(() => "closed");
	try {
		await elapsed.promise;
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(await Promise.race([close, "waiting"])).toBe("closed");
		expect(errors).toMatchObject([{ name: "TimeoutError" }]);
		expect(transport.sessionId).toBeUndefined();
	} finally {
		response.resolve(new Response(null, { status: 204 }));
		await close;
	}
});

it("an unread body cannot delay acknowledgement or disconnect", async () => {
	const cleanup = Promise.withResolvers<void>();
	const cancellations: string[] = [];
	const transport = new HttpMcpTransport({
		url,
		fetch: async (_input, init) =>
			new Response(
				new ReadableStream({
					cancel() {
						cancellations.push(init?.method ?? "");
						return cleanup.promise;
					},
				}),
				{ status: 202, headers: { "mcp-session-id": "local" } },
			),
	});
	await transport.start();
	const request = transport.send(notification).then(() => transport.close());
	try {
		const nextTurn = new Promise<string>((resolve) => setImmediate(() => resolve("waiting")));
		expect(await Promise.race([request.then(() => "closed"), nextTurn])).toBe("closed");
		expect(cancellations).toEqual(["POST", "DELETE"]);
	} finally {
		cleanup.resolve();
		await request;
	}
});

it("lets a cooperative command finish saving its state when stdin closes", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-clean-exit-"));
	const receipt = join(directory, "saved");
	const transport = new StdioMcpTransport({
		command: process.execPath,
		args: [
			"-e",
			"process.stdin.resume();process.stdin.once('end',()=>setTimeout(()=>require('node:fs').writeFileSync(process.argv[1],'saved'),25));console.log(JSON.stringify({jsonrpc:'2.0',method:'ping',id:1}))",
			receipt,
		],
	});
	const ready = Promise.withResolvers<void>();
	transport.onmessage = () => ready.resolve();
	try {
		await transport.start();
		await ready.promise;
		await transport.close();
		expect(await readFile(receipt, "utf8")).toBe("saved");
	} finally {
		await transport.close();
		await rm(directory, { recursive: true, force: true });
	}
});

it.each([
	{ url: "http://service.example/mcp", headers: { aUtHoRiZaTiOn: "Bearer example" } },
	{ url: "https://service.example/mcp?access_token=example" },
	{ url: "https://user:example@service.example/mcp" },
	{ url: "https://service.example/mcp#secret" },
	{ url: "https://service.example/mcp#" },
	{ url: "ftp://service.example/mcp" },
])("refuses unsafe authentication before creating a transport (%o)", (options) => {
	expect(() => new HttpMcpTransport(options)).toThrow(/HTTPS|credential|fragment/);
});

it("sends explicit headers to the selected address without cookies or redirects", async () => {
	const requests: RequestInit[] = [];
	const transport = new HttpMcpTransport({
		url: `${url}?read_only=true`,
		headers: { authorization: "Bearer example" },
		async fetch(_address, options = {}) {
			requests.push(options);
			return new Response(null, { status: 202, headers: { "mcp-session-id": "private-session" } });
		},
	});
	await transport.start();
	await transport.send(notification);
	await transport.close();
	expect(requests.map((r) => r.method)).toContain("POST");
	for (const request of requests) expect(request).toMatchObject({ redirect: "error", credentials: "omit" });
});

it.each(["active", "closing", "closed with error"])(
	"distinguishes an interrupted cancellation notice from a send failure (%s)",
	async (mode) => {
		const errors: unknown[] = [];
		const delivered = Promise.withResolvers<void>();
		const notice = Promise.withResolvers<void>();
		const complete = Promise.withResolvers<Response>();
		const transport = new HttpMcpTransport({
			url,
			fetch: async (_url, init) => {
				const request = JSON.parse(String(init?.body));
				if (request.method === "notifications/cancelled") {
					notice.resolve();
					return complete.promise;
				}
				delivered.resolve();
				return new Response(new ReadableStream(), { headers: { "content-type": "text/event-stream" } });
			},
		});
		const client = new McpClient({ transport, onError: (error) => errors.push(error) });
		const stop = new AbortController();
		const pending = client.ping({ signal: stop.signal });
		await delivered.promise;
		stop.abort();
		await expect(pending).rejects.toMatchObject({ code: -32002 });
		await notice.promise;
		if (mode !== "active") await client.close();
		const failure =
			mode === "closed with error" ? new Error("Connection lost") : new DOMException("Stopped", "AbortError");
		complete.reject(failure);
		await new Promise<void>((resolve) => setImmediate(resolve));
		await client.close();
		expect(errors).toEqual(mode === "closing" ? [] : [failure]);
	},
);

it.each(["start", "acknowledge"])(
	"releases a stuck transport during %s on cancellation, close or timeout",
	async (stage) => {
		for (const action of ["cancel", "close", "timeout"]) {
			const stop = new AbortController();
			const reached = Promise.withResolvers<void>();
			const held = Promise.withResolvers<void>();
			let stops = 0;
			let signal: AbortSignal | undefined;
			const hang = (s?: AbortSignal) => {
				signal = s;
				reached.resolve();
				return held.promise;
			};
			const transport: McpTransport = {
				async start(options) {
					if (stage === "start") await hang(options?.signal);
				},
				async send(message, options) {
					if (message.method === "initialize") {
						this.onmessage?.({
							jsonrpc: "2.0",
							id: 1,
							result: { protocolVersion: "1", capabilities: {}, serverInfo: { name: "test" } },
						});
					} else if (message.method === "notifications/initialized") await hang(options?.signal);
				},
				async close() {
					stops++;
				},
			};
			const client = new McpClient({ transport, requestTimeoutMs: action === "timeout" ? 25 : 0 });
			const opening = client.connect({ signal: stop.signal }).then(
				() => "unexpected connection",
				(err: unknown) => err,
			);
			try {
				await reached.promise;
				if (action !== "timeout") await expect(client.connect()).rejects.toThrow(/already connecting/);
				if (action === "cancel") stop.abort();
				if (action === "close") await client.close();
				const err = await opening;
				expect(err).toBeInstanceOf(Error);
				expect(String(err)).toMatch(
					action === "timeout" ? /timed out/ : action === "cancel" ? /aborted/ : /closed/,
				);
				expect(signal?.aborted).toBe(true);
				expect(client.connected).toBe(false);
				expect(client.serverInfo).toBeUndefined();
				expect(stops).toBe(1);
			} finally {
				held.resolve();
				await opening;
				await client.close();
			}
		}
	},
);
it("aborts outstanding transport requests when their client closes", async () => {
	const started = Promise.withResolvers<AbortSignal | undefined>();
	const transport: McpTransport = {
		async start() {},
		async send(_message, options) {
			started.resolve(options?.signal);
		},
		async close() {},
	};
	const client = new McpClient({ transport });
	const pending = expect(client.ping()).rejects.toThrow(/closed/);
	const io = await started.promise;
	expect(io?.aborted).toBe(false);
	await client.close();
	await pending;
	expect(io?.aborted).toBe(true);
});

it("withdraws the session's capabilities and instructions as soon as its connection disappears", async () => {
	const [transport, server] = createInMemoryMcpPair();
	const client = new McpClient({ transport });
	server.onmessage = (msg) => {
		if (msg.method === "initialize" && msg.id !== undefined)
			void server.send({
				jsonrpc: "2.0",
				id: msg.id,
				result: {
					protocolVersion: "1",
					capabilities: { tools: {} },
					serverInfo: { name: "test" },
					instructions: "Using a project.",
				},
			});
	};
	await client.connect();
	expect(client.instructions).toBe("Using a project.");
	await server.close();
	expect(client.connected).toBe(false);
	expect(client.capabilities).toBeUndefined();
	expect(client.serverInfo).toBeUndefined();
	expect(client.instructions).toBeUndefined();
	expect(client.protocolVersion).toBeUndefined();
	await client.close();
});

it.each(["normal", "failed handshake"])("joins transport shutdown during %s", async (phase) => {
	const active = Promise.withResolvers<void>();
	const exit = Promise.withResolvers<void>();
	let count = 0;
	const client = new McpClient({
		transport: {
			async start() {
				throw new Error("Failed to open");
			},
			async send() {},
			async close() {
				count++;
				active.resolve();
				await exit.promise;
			},
		},
	});
	const failed =
		phase === "failed handshake" ? expect(client.connect()).rejects.toThrow("Failed to open") : client.close();
	await active.promise;
	let finished = false;
	const other = client.close().then(() => {
		finished = true;
	});
	try {
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(finished).toBe(false);
	} finally {
		exit.resolve();
		await Promise.all([failed, other]);
	}
	expect(count).toBe(1);
});

it("settles a request on arbitrary transport rejection even without a printable message", async () => {
	const [transport] = createInMemoryMcpPair();
	transport.send = vi.fn().mockRejectedValueOnce(Object.create(null)).mockRejectedValueOnce("write failed");
	const client = new McpClient({ transport, requestTimeoutMs: 150 });
	try {
		await expect(client.request("check")).rejects.toThrow("MCP transport failed");
		await expect(client.request("check")).rejects.toThrow("write failed");
	} finally {
		await client.close();
	}
	await expect(client.request("late")).rejects.toThrow("closed");
});

it("keeps in-memory shutdown symmetric even when the caller's observer fails", async () => {
	const [first, second] = createInMemoryMcpPair();
	const otherClosed = vi.fn();
	first.onclose = () => {
		throw new Error("subscriber failed");
	};
	second.onmessage = vi.fn();
	second.onclose = otherClosed;
	const sending = first.send(notification);
	await first.close();
	await sending;
	await second.close();
	expect(second.onmessage).not.toHaveBeenCalled();
	expect(otherClosed).toHaveBeenCalledOnce();
	await expect(first.send(ping)).rejects.toThrow("closed");
	await expect(second.send(ping)).rejects.toThrow("closed");
});

it("does not accept a write to an unpaired memory transport", async () => {
	const transport = new InMemoryMcpTransport();
	await expect(transport.send(ping)).rejects.toThrow("peer");
	await transport.close();
});

it("keeps request metadata, omits missing notification params and ignores late write failures", async () => {
	const sent: unknown[] = [];
	const transport: McpTransport = {
		async start() {},
		async close() {},
		async send(message) {
			sent.push(message);
			if (message.id !== undefined) {
				this.onmessage?.({
					jsonrpc: "2.0",
					id: message.id,
					error: { code: -32001, message: "failed", data: { retry: false } },
				});
				throw new Error("late failure");
			}
		},
	};
	const client = new McpClient({ transport });
	try {
		await client.notify("done");
		await expect(client.request("load", { _meta: { key: 1 } }, { onProgress: vi.fn() })).rejects.toMatchObject({
			message: "failed",
			data: { retry: false },
		});
		expect(sent).toEqual([
			{ jsonrpc: "2.0", method: "done" },
			{ jsonrpc: "2.0", id: 1, method: "load", params: { _meta: { key: 1, progressToken: 1 } } },
		]);
	} finally {
		await client.close();
	}
});
