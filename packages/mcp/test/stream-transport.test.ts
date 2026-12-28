import { once } from "node:events";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { expect, it } from "vitest";
import { McpClient, StreamMcpTransport, type McpTransportMessage } from "../src/client-entry.ts";

const ping = { jsonrpc: "2.0", method: "ping", id: 3 } as const;
const text = new TextEncoder();

it("communicates with a process started and monitored by the application", async () => {
	const program = [
		"const lines = require('node:readline').createInterface({ input: process.stdin });",
		"lines.on('line', raw => {",
		"const {id, method, params} = JSON.parse(raw); if (id === undefined) return;",
		"const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, serverInfo: { name: 'started outside', version: '1' }, capabilities: {} } : 'received ' + params.command;",
		"console.log(JSON.stringify({jsonrpc:'2.0',id,result}));",
		"});",
	].join("\n");
	const child = spawn(process.execPath, ["-e", program], { stdio: ["pipe", "pipe", "ignore"] });
	const ended = once(child, "close");
	const readable = Readable.toWeb(child.stdout);
	const writable = Writable.toWeb(child.stdin);
	const transport = new StreamMcpTransport({ readable, writable });
	const client = new McpClient({ transport });
	try {
		expect((await client.connect()).serverInfo.name).toBe("started outside");
		await expect(client.request("echo", { command: "line\n2 🗂" })).resolves.toBe("received line\n2 🗂");
		await client.close();
		expect(await ended).toEqual([0, null]);
		expect(readable.locked).toBe(false);
		expect(writable.locked).toBe(false);
	} finally {
		child.kill();
		await client.close();
	}
});

function pair(maxMessageBytes = 512, ignoreNonRpcOutput = false) {
	let input: ReadableStreamDefaultController<Uint8Array> | undefined;
	const writes: string[] = [];
	const readable = new ReadableStream<Uint8Array>({
		start(controller) {
			input = controller;
		},
	});
	const writable = new WritableStream<Uint8Array>({
		write(bytes) {
			writes.push(new TextDecoder().decode(bytes));
		},
		close() {
			writes.push("closed");
		},
	});
	const transport = new StreamMcpTransport({ readable, writable, maxMessageBytes, ignoreNonRpcOutput });
	const closed = Promise.withResolvers<void>();
	let count = 0;
	const errors: string[] = [];
	const messages: McpTransportMessage[] = [];
	transport.onmessage = (message) => messages.push(message);
	transport.onerror = (error) => errors.push(error.message);
	transport.onclose = () => {
		count++;
		closed.resolve();
	};
	if (!input) throw new Error("Expected the readable stream to start.");
	return {
		input,
		readable,
		writable,
		transport,
		writes,
		errors,
		messages,
		closed: closed.promise,
		count: () => count,
	};
}

it("preserves partial UTF-8, validates each record and releases both ends at EOF", async () => {
	const p = pair();
	const result = { jsonrpc: "2.0", id: 1, result: "a😀z" };
	const bytes = text.encode(
		["  ", "bad", '{"jsonrpc":"2.0","id":false}', JSON.stringify(result), JSON.stringify(ping), ""].join("\r\n"),
	);
	await expect(p.transport.send(ping)).rejects.toThrow(/connected/);
	await p.transport.start();
	await p.transport.start();
	await p.transport.send(ping);
	for (const byte of bytes) p.input.enqueue(Uint8Array.of(byte));
	p.input.close();
	await p.closed;
	await Promise.all([p.transport.close(), p.transport.close()]);
	expect(p.count()).toBe(1);
	expect(p.errors).toHaveLength(2);
	expect(p.messages).toEqual([result, ping]);
	expect(p.writes).toEqual([`${JSON.stringify(ping)}\n`, "closed"]);
	expect(p.readable.locked || p.writable.locked).toBe(false);
	await expect(p.transport.start()).rejects.toThrow(/closed/);
});

it("closes on an oversized frame and discards the rest of that stream", async () => {
	const p = pair(10);
	await p.transport.start();
	p.input.enqueue(text.encode("界界界界"));
	await p.closed;
	expect(p.errors).toEqual([expect.stringMatching(/10 bytes/)]);
	expect(p.messages).toEqual([]);
	expect(p.writes).toEqual(["closed"]);
});

it("does not leave one end locked if the other is in use", async () => {
	const p = pair();
	const other = p.writable.getWriter();
	await expect(p.transport.start()).rejects.toThrow();
	expect(p.readable.locked).toBe(false);
	await p.transport.close();
	expect(p.writes).toEqual([]);
	other.releaseLock();
});

it("settles outstanding RPCs on read failure and releases both locks", async () => {
	const p = pair();
	const client = new McpClient({ transport: p.transport });
	await p.transport.start();
	const reply = client.request("check");
	await expect.poll(() => p.writes.length).toBe(1);
	p.input.error(new Error("stream lost"));
	await expect(reply).rejects.toThrow(/stream lost/);
	await client.close();
	expect(p.writes.filter((v) => v === "closed")).toHaveLength(1);
});

it("closes once on cancellation without delivering any other buffered frames", async () => {
	const p = pair();
	await p.transport.start();
	p.transport.onmessage = (value) => {
		p.messages.push(value);
		void p.transport.close();
	};
	p.input.enqueue(text.encode(`${JSON.stringify(ping)}\n`.repeat(2)));
	await p.closed;
	expect(p.messages).toEqual([ping]);
	expect(p.count()).toBe(1);
});

it("reports loss of the write channel even while the server stays silent", async () => {
	const control = Promise.withResolvers<WritableStreamDefaultController>();
	const writable = new WritableStream<Uint8Array>({ start: (sender) => control.resolve(sender) });
	const readable = new ReadableStream<Uint8Array>();
	const transport = new StreamMcpTransport({ readable, writable });
	const errors: string[] = [];
	transport.onerror = (error) => errors.push(error.message);
	const closed = Promise.withResolvers<void>();
	transport.onclose = closed.resolve;
	await transport.start();
	(await control.promise).error(new Error("host disconnected"));
	try {
		await expect.poll(() => errors, { timeout: 550 }).toEqual(["host disconnected"]);
		await closed.promise;
		expect(readable.locked || writable.locked).toBe(false);
	} finally {
		await transport.close();
	}
});

it("interrupts a write waiting for the caller during shutdown", async () => {
	const writing = Promise.withResolvers<void>();
	const writable = new WritableStream<Uint8Array>({
		async write(_, controller) {
			writing.resolve();
			await new Promise<void>((done) => controller.signal.addEventListener("abort", () => done(), { once: true }));
		},
	});
	const readable = new ReadableStream<Uint8Array>();
	const transport = new StreamMcpTransport({ readable, writable });
	await transport.start();
	const sending = transport.send(ping);
	await writing.promise;
	await transport.close();
	await sending;
	expect(readable.locked || writable.locked).toBe(false);
}, 1100);

it("releases the read side if the write stream cannot be acquired", async () => {
	const readable = new ReadableStream<Uint8Array>();
	const transport = new StreamMcpTransport({
		readable,
		writable: {
			locked: false,
			getWriter() {
				throw new Error("writer unavailable");
			},
		},
	});
	await expect(transport.start()).rejects.toThrow("writer unavailable");
	expect(readable.locked).toBe(false);
});

it.each([true, false])("reports stream faults only before shutdown (closing %s)", async (closing) => {
	const p = pair();
	await p.transport.start();
	p.input.error(Object.create(null));
	if (closing) await p.transport.close();
	await p.closed;
	expect(p.errors).toEqual(closing ? [] : ["MCP transport failed"]);
	expect(p.readable.locked || p.writable.locked).toBe(false);
});

it("tolerates log output without silently swallowing an invalid RPC response", async () => {
	const p = pair(512, true);
	await p.transport.start();
	p.input.enqueue(
		text.encode(
			["", "diagnostic", "null", "{}", '{"jsonrpc":"2.0","result":true}', JSON.stringify(ping), ""].join("\n"),
		),
	);
	p.input.close();
	await p.closed;
	expect(p.errors).toEqual(["Invalid JSON-RPC message from MCP server"]);
	expect(p.messages).toEqual([ping]);
});
