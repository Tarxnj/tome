import { expect, it } from "vitest";
import { HttpMcpTransport, McpClient, createInMemoryMcpPair } from "../src/index.ts";
import { StdioMcpTransport } from "../src/stdio.ts";

const ping = { jsonrpc: "2.0", id: 1, method: "ping" } as const;
const url = "https://example.invalid/mcp";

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

it("accepts an event batch at EOF, handles JSON batches and rejects HTTP failures", async () => {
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
		{ jsonrpc: "2.0", id: "3", result: null },
		{ jsonrpc: "2.0", id: 0, error: { code: -32000, message: "busy" } },
		{ jsonrpc: "2.0", method: "notifications/initialized" },
	]);
	await expect(transport.send(ping)).rejects.toMatchObject({ code: 503 });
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

it("finishes an old session deletion without closing the replacement session", async () => {
	const removed = Promise.withResolvers<Response>();
	const sent: Headers[] = [];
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
	removed.resolve(new Response(null, { status: 204 }));
	await cleanup;
	await transport.send(ping);
	expect(sent[1]?.has("mcp-protocol-version")).toBe(false);
	expect(sent[2]?.get("mcp-protocol-version")).toBe("2025-03-26");
	expect(sent[2]?.get("mcp-session-id")).toBe("2");
	expect(closes).toBe(0);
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

it.each(["disconnect", "cancel"])("releases a pending event read on %s even with a custom fetch", async (action) => {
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
		fetch: async () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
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
