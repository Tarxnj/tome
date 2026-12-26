import { once } from "node:events";
import { readSchema, TerminalUpdateSchema } from "@tome/shared";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { WebSocket, WebSocketServer } from "ws";
import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { terminalInput, openTerminal, attachTerminalClient, type TerminalState } from "../server/terminal-sessions.js";

it("publishes the failed launch and releases the input stream after a lost terminal", async () => {
	const { dataDir } = await startServer();
	const host = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(host, "listening");
	const address = host.address();
	if (!address || typeof address === "string") throw new Error("Missing address.");
	const connected = once(host, "connection");
	const client = new WebSocket(`ws://127.0.0.1:${address.port}`);
	const state: TerminalState = { terminal: null, terminalClients: new Set() };
	const changes: boolean[] = [];
	try {
		const [socket] = await connected;
		if (!(socket instanceof WebSocket)) throw new Error("Missing terminal connection.");
		const output: string[] = [];
		client.on("message", (raw) => output.push(String(raw)));
		vi.stubEnv("PATH", dataDir);
		const broken = openTerminal(state, dataDir, 80, 24, [join(dataDir, "missing")], false, () =>
			changes.push(state.terminal !== null),
		);
		let active = true;
		attachTerminalClient(state, socket, () => {
			if (active) return broken;
			throw new Error("No command available.");
		});
		active = false;
		await expect.poll(() => output.join("")).toContain("terminal unavailable");
		expect(state.terminal).toBeNull();
		expect(changes).toEqual([true, false]);
		const closing = once(client, "close", { signal: AbortSignal.timeout(3000) });
		client.send(JSON.stringify({ type: "input", data: "Retry" }));
		const [code] = await closing;
		expect(code).toBe(1011);
		await expect.poll(() => state.terminalClients.size).toBe(0);
	} finally {
		vi.unstubAllEnvs();
		client.terminate();
		for (const ws of host.clients) ws.terminate();
		await new Promise<void>((resolve) => host.close(() => resolve()));
	}
});

it("frames UTF-8 bytes for the PTY bridge and normalizes input lines for a Windows terminal", () => {
	const bytes = Buffer.from("A\rB\nC\r\nπ");
	expect(terminalInput("win32", 0, bytes)).toBe("A\r\nB\r\nC\r\nπ");
	expect(terminalInput("win32", 1, Buffer.alloc(4))).toBeUndefined();
	expect(terminalInput("linux", 0, bytes)).toEqual(Buffer.concat([Buffer.from([0, 0, 0, 0, bytes.length]), bytes]));
});

it("keeps a UTF-8 character split between scrollback and live output and leaves an exited shell stopped on resize", async () => {
	const { server } = await startServer();
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const session = server.computer.ensureTerminal(id, workspaceDir, 100, 28, undefined, [
		process.execPath,
		"-e",
		"setInterval(()=>{},1000)",
	]);
	const output = expectPresent(session.child.stdout);
	const bytes = Buffer.from("a🪐b");
	output.emit("data", bytes.subarray(0, 3));
	const socket = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${id}/terminal`, [
		`tome-token.${server.token}`,
	]);
	const chunks: Buffer[] = [];
	let ready = false;
	socket.on("message", (data, binary) => {
		if (binary && Buffer.isBuffer(data)) chunks.push(data);
		else {
			const update = readSchema(TerminalUpdateSchema, JSON.parse(String(data)));
			if (update.type === "snapshot") chunks.push(Buffer.from(update.data));
			if (update.type === "ready") ready = true;
		}
	});
	const transcript = () => Buffer.concat(chunks).toString("utf8");
	try {
		await expect.poll(() => ready).toBe(true);
		output.emit("data", bytes.subarray(3));
		await expect.poll(transcript).toContain("b");
		expect(transcript()).toBe("a🪐b");
		session.child.kill();
		await expect.poll(transcript).toContain("shell exited");
		const pong = once(socket, "pong", { signal: AbortSignal.timeout(3000) });
		socket.send(JSON.stringify({ type: "resize", cols: 90, rows: 24 }));
		socket.ping();
		await pong;
		expect(server.computer.getStatus(id, workspaceDir).terminalRunning).toBe(false);
	} finally {
		socket.terminate();
	}
});

it("drains the final output when the program exits with unread bytes on its pipe", async () => {
	const { server } = await startServer();
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const session = server.computer.ensureTerminal(id, workspaceDir, 100, 28, undefined, [
		process.execPath,
		"-e",
		'process.stdout.write("final words")',
	]);
	const output = expectPresent(session.child.stdout);
	output.pause();
	const closed = once(session.child, "close", { signal: AbortSignal.timeout(4000) });
	await once(session.child, "exit", { signal: AbortSignal.timeout(4000) });
	output.resume();
	await closed;
	expect(session.scrollback.toString("utf8")).toContain("final words");
});

it.skipIf(process.platform === "win32")(
	"drains an echoing PTY while a large paste is still being written",
	async () => {
		const { server } = await startServer();
		const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
		const session = server.computer.ensureTerminal(id, workspaceDir, 100, 28, undefined, [
			process.execPath,
			"-e",
			`
			process.stdin.setRawMode(true);
			process.stdin.pipe(process.stdout);
			process.stdout.write("ready");
			setTimeout(()=>process.exit(),5000).unref();
		`,
		]);
		await expect.poll(() => session.scrollback.toString()).toBe("ready");
		const paste = Buffer.from("🪐".repeat(65536));
		const output: Buffer[] = [];
		expectPresent(session.child.stdout).on("data", (chunk: Buffer) => output.push(chunk));
		expectPresent(session.child.stdin).write(expectPresent(terminalInput(process.platform, 0, paste)));
		await expect.poll(() => Buffer.concat(output).length, { timeout: 3000 }).toBe(paste.length);
		expect(Buffer.concat(output).equals(paste)).toBe(true);
	},
);
