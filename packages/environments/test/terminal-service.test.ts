import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, readFile, writeFile, mkdir, chmod, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { createConnection, createServer, Socket } from "node:net";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { test, expect, onTestFinished, vi } from "vitest";
import { tryProcessLock } from "@tome/kit/sqlite/node";
import { TerminalSessions, terminalResize, terminalCommand, terminalInput } from "../src/node/index.ts";
import { terminalModule } from "../src/node/terminal-connection.ts";
import {
	socketLocation,
	clearStaleSocket,
	removeServiceFile,
	secureSocket,
	receive,
	send,
	serviceDirectory,
	publish,
	maxLine,
} from "../src/node/terminal-ipc.ts";

const windows = process.platform === "win32";
async function project() {
	const cwd = await mkdtemp(join(tmpdir(), "tome-shell-"));
	const directory = join(cwd, "sessions");
	const marker = join(directory, "service");
	const session = (scope = "code") =>
		new TerminalSessions({
			directory,
			cwd,
			scope,
			env: {
				PATH: process.env.PATH,
				HOME: cwd,
				TOME_TEST_GROUP: scope,
				SHELL: "/bin/sh",
				ENV: "",
				SystemRoot: process.env.SystemRoot,
				ComSpec: process.env.ComSpec,
			},
		});
	onTestFinished(async () => {
		await rm(cwd, { recursive: true, force: true, maxRetries: 10 });
	});
	return { directory, marker, session };
}

test("reattaches to a running command at a byte boundary, across callers and terminal sizes", async () => {
	const { session, marker } = await project();
	expect(await session().list()).toEqual([]);
	expect(existsSync(marker)).toBe(false);
	const main = session();
	const other = session("notes");
	try {
		await Promise.all([main.open("build"), other.open("build")]);
		await expect(main.open("--flag")).rejects.toThrow(/name/);
		expect(await session().list()).toEqual(["build"]);
		const viewer = await main.connect("build");
		viewer.resize(83, 22);
		await viewer.write(Buffer.from(windows ? "set TOMEPROBE=ready\r" : "export TOMEPROBE=ready\r"));
		const size = async () => {
			const peer = await session().connect("build");
			peer.detach();
			return [peer.columns, peer.rows];
		};
		await expect.poll(size).toEqual([83, 22]);
		viewer.detach();
		await expect(viewer.write(Buffer.from("late"))).rejects.toThrow("disconnected");
		await main.send("build", windows ? "echo MARK_%TOMEPROBE%" : "printf 'MARK_%s\\n' \"$TOMEPROBE\"", "Enter");
		await expect.poll(() => main.read("build"), { timeout: 3000 }).toContain("MARK_ready");
		expect(await other.read("build")).not.toContain("MARK_ready");
		await other.send(
			"build",
			windows ? "echo CHOSEN_%TOME_TEST_GROUP%" : "printf 'CHOSEN_%s\\n' \"$TOME_TEST_GROUP\"",
			"Enter",
		);
		await expect.poll(() => other.read("build")).toContain("CHOSEN_notes");
		const second = await session().connect("build");
		const cursor = { instance: second.instance, offset: second.end };
		second.detach();
		await main.send("build", windows ? "echo NEXT_%TOMEPROBE%" : "printf 'NEXT_%s\\n' \"$TOMEPROBE\"", "Enter");
		await expect.poll(() => session().read("build")).toContain("NEXT_ready");
		const third = await session().connect("build", cursor);
		expect(third.offset).toBe(cursor.offset);
		expect(third.skipped).toBe(0);
		const parts: Uint8Array[] = [];
		try {
			for await (const bytes of third.output) {
				parts.push(bytes);
				if (Buffer.concat(parts).includes("NEXT_ready")) break;
			}
			expect(Buffer.concat(parts).toString()).not.toContain("MARK_ready");
		} finally {
			third.detach();
		}
		await main.close("build");
		await main.open("build");
		const changed = await main.connect("build", cursor);
		expect(changed.instance).not.toBe(cursor.instance);
		expect(changed.offset).toBe(0);
		changed.detach();
		await expect(main.read("missing")).rejects.toThrow(/No such/);
		await expect(main.send("build", "a".repeat(65537))).rejects.toThrow(/64 KiB/);
		await main.close("build");
		expect(await session().list()).toEqual([]);
		expect(await other.list()).toEqual(["build"]);
	} finally {
		for (const group of [main, other]) for (const name of await group.list()) await group.close(name);
	}
	await expect.poll(() => existsSync(marker), { timeout: 6500 }).toBe(false);
}, 15000);

test.skipIf(windows)(
	"closing a session also stops its foreground job when the program ignores hangup",
	async () => {
		const { session } = await project();
		const main = session();
		const listener = createServer();
		listener.listen(0, "127.0.0.1");
		await once(listener, "listening");
		const address = listener.address();
		if (!address || typeof address === "string") throw Error("Missing test listener.");
		let child: Socket | undefined;
		listener.on("connection", (socket) => {
			child = socket;
			socket.resume();
		});
		try {
			await main.open("task");
			await main.send(
				"task",
				`python3 -c 'import signal,socket; signal.signal(signal.SIGHUP,signal.SIG_IGN); signal.signal(signal.SIGTERM,signal.SIG_IGN); socket.create_connection(("127.0.0.1",${address.port}),10).recv(1)'`,
				"Enter",
			);
			await expect.poll(() => child?.destroyed, { timeout: 5000 }).toBe(false);
			await main.close("task");
			await expect.poll(() => child?.destroyed, { timeout: 2000 }).toBe(true);
		} finally {
			child?.destroy();
			listener.close();
			for (const name of await main.list()) await main.close(name);
		}
	},
	15000,
);

test("refuses an unauthorized local client and keeps the session available", async () => {
	const { session, marker } = await project();
	const active = session();
	await active.open("test");
	try {
		const key = await readFile(marker, "utf8");
		const socket = createConnection(socketLocation(key));
		const closed = once(socket, "close", { signal: AbortSignal.timeout(3000) });
		socket.write(`${JSON.stringify({ action: "list", token: "0".repeat(64), scope: "0".repeat(64) })}\n`);
		socket.resume();
		await closed;
		expect(socket.bytesRead).toBe(0);
		expect(await session().list()).toEqual(["test"]);
		expect(active.attach("test").join(" ")).not.toContain(key);
	} finally {
		await active.close("test");
	}
});

test("keeps metadata private, rejects invalid dimensions and fails closed on an invalid service file", async () => {
	const { directory, marker, session } = await project();
	for (const [cols, rows] of [
		[0, 2],
		[99999, 120],
		[3, 1.5],
	] as const)
		expect(() => terminalResize(cols, rows)).toThrow(/dimensions/);
	expect(() => new TerminalSessions({ scope: "self", cwd: tmpdir(), directory: "relative" })).toThrow(/absolute/);
	await expect(session().connect("none")).rejects.toThrow(/not running/);
	await expect(session().send("none", "x")).rejects.toThrow(/No such/);
	await expect(session().read("none")).rejects.toThrow(/No such/);
	await expect(session().observe("none")).rejects.toThrow(/No such/);
	await expect(session().close("none")).rejects.toThrow(/No such/);
	await mkdir(directory, { mode: 0o700 });
	if (!windows) {
		await chmod(directory, 0o755);
		await expect(session().list()).rejects.toThrow(/private/);
		await chmod(directory, 0o700);
	}
	for (const descriptor of ["not a descriptor", "z".repeat(64)]) {
		await writeFile(marker, descriptor);
		await expect(session().list()).rejects.toThrow(/Invalid terminal service state/);
	}
});

test("rejects malformed client requests and disconnects all viewers when access is revoked", async () => {
	const { directory, marker, session } = await project();
	serviceDirectory(directory, true);
	const child = fork(terminalModule("worker"), [directory], { execArgv: [] });
	const closed = once(child, "close");
	try {
		await once(child, "disconnect", { signal: AbortSignal.timeout(5000) });
		const token = await readFile(marker, "utf8");
		const address = socketLocation(token);
		const request = async (partial: object) => {
			const socket = createConnection(address);
			try {
				await once(socket, "connect");
				send(socket, { token, scope: "1".repeat(64), action: "open", name: "raw", cwd: directory, ...partial });
				return await receive(socket);
			} finally {
				socket.destroy();
			}
		};
		await expect(request({ token: "x" })).rejects.toThrow(/disconnect/);
		await expect(request({ scope: "invalid" })).rejects.toThrow(/disconnect/);
		for (const options of [{}, { env: { "X=Y": "test" } }, { env: { PATH: 1 } }, { env: {}, cwd: "relative" }])
			expect(await request(options)).toEqual({ error: "Terminal action failed." });
		expect(await request({ action: "list" })).toEqual({ names: [] });
		expect(
			await request({
				env: {
					PATH: process.env.PATH,
					HOME: directory,
					SystemRoot: process.env.SystemRoot,
					ComSpec: process.env.ComSpec,
					SHELL: "/bin/sh",
				},
			}),
		).toEqual({ ok: true });
		for (const frame of [{}, { data: "x".repeat(98304) }, { rows: 0, columns: 0 }]) {
			expect(await request({ action: "input", ...frame })).toEqual({ error: "Terminal action failed." });
		}
		expect(await request({ action: "close" })).toEqual({ ok: true });
		const main = session();
		await main.open("build");
		await expect(main.open("build")).rejects.toThrow(/already/);
		const viewer = await main.connect("build");
		viewer.resize(91, 23);
		await viewer.write(Buffer.from("echo changed\r"));
		await expect.poll(() => main.read("build"), { timeout: 3000 }).toContain("changed");
		const peer = await main.connect("build");
		expect([peer.columns, peer.rows]).toEqual([91, 23]);
		await main.send("build", "echo live", "Enter");
		await session("other").open("build");
		expect(await main.list()).toEqual(["build"]);
		await session("other").close("build");
		await rm(marker);
		expect(await closed).toEqual([0, null]);
		for (const attached of [viewer, peer]) {
			for await (const chunk of attached.output) expect(chunk.byteLength).toBeGreaterThan(0);
		}
		expect(await main.list()).toEqual([]);
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill();
		await closed;
	}
}, 15000);

test("closing an attached command leaves the interactive shell available for the next caller", async () => {
	const { session } = await project();
	const service = session();
	await service.open("work");
	const [command, ...args] = service.attach("work");
	if (!command) throw new Error("Missing terminal command");
	const viewer = spawn(command, args);
	const closed = once(viewer, "close");
	let output = "";
	let logs = "";
	viewer.stdout.setEncoding("utf8").on("data", (chunk) => {
		output += chunk;
	});
	viewer.stderr.setEncoding("utf8").on("data", (chunk) => {
		logs += chunk;
	});
	try {
		viewer.stdin.write(
			windows
				? "set TOMEPROBE=linked\r\necho CONNECT_%TOMEPROBE%\r\n"
				: "export TOMEPROBE=linked\rprintf 'CONNECT_%s\\n' \"$TOMEPROBE\"\r",
		);
		await expect.poll(() => output, { timeout: 5000 }).toContain("CONNECT_linked");
		viewer.stdin.end();
		const result = await closed;
		expect(result, logs).toEqual([0, null]);
		await service.send("work", windows ? "echo AGAIN_%TOMEPROBE%" : "printf 'AGAIN_%s\\n' \"$TOMEPROBE\"", "Enter");
		await expect.poll(() => service.read("work")).toContain("AGAIN_linked");
	} finally {
		if (viewer.exitCode === null && viewer.signalCode === null) viewer.kill();
		await service.close("work");
		await closed;
	}
}, 15000);

test("resumes after a stale service file and refuses invalid cursors before attaching", async () => {
	const { directory, session } = await project();
	const main = session();
	serviceDirectory(directory, true);
	publish(directory, randomBytes(32).toString("hex"));
	expect(await main.list()).toEqual([]);
	await expect(main.connect("work")).rejects.toThrow("not running");
	await main.open("work");
	try {
		await expect(main.connect("work", { instance: "", offset: 0 })).rejects.toThrow("cursor");
		await expect(main.connect("work", { instance: "earlier", offset: -1 })).rejects.toThrow("cursor");
		expect(await main.list()).toEqual(["work"]);
	} finally {
		await main.close("work");
	}
}, 10000);

async function startWorker() {
	const { directory, marker, session } = await project();
	serviceDirectory(directory, true);
	return { directory, marker, session: session(), ...(await startService(directory)) };
}

async function startService(directory: string) {
	const worker = fork(terminalModule("worker"), [directory], { execArgv: [], silent: true });
	const done = once(worker, "close");
	onTestFinished(async () => {
		if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGTERM");
		const force = setTimeout(() => worker.kill("SIGKILL"), 4000);
		try {
			await done;
		} finally {
			clearTimeout(force);
		}
	});
	await once(worker, "disconnect", { signal: AbortSignal.timeout(5000) });
	return { worker, done };
}

test.skipIf(windows)(
	"retires only the broken terminal when its bridge drops input and ignores shutdown",
	async () => {
		const { directory, session, worker, done } = await startWorker();
		const broken = new TerminalSessions({
			directory,
			cwd: directory,
			scope: "code",
			env: { PATH: directory, TEST_NODE: process.execPath },
		});
		await writeFile(join(directory, "python3"), '#!/bin/sh\nexec "$TEST_NODE" broken.cjs\n', { mode: 0o700 });
		await writeFile(
			join(directory, "broken.cjs"),
			`
		const fs = require("node:fs");
		process.on("SIGTERM", () => fs.writeFileSync("termination", "requested"));
		fs.closeSync(0);
		process.stdout.write("input closed");
		setTimeout(() => process.exit(1), 20000);
	`,
		);
		try {
			await session.open("healthy");
			await broken.open("broken");
			await expect.poll(() => broken.read("broken"), { timeout: 4000 }).toContain("input closed");
			await expect(broken.send("broken", "test")).rejects.toThrow(/Terminal action failed/);
			await expect.poll(() => existsSync(join(directory, "termination"))).toBe(true);
			await Promise.all([broken.close("broken"), session.close("broken")]);
			expect(await session.list()).toEqual(["healthy"]);
			expect(await readFile(join(directory, "termination"), "utf8")).toBe("requested");
			await session.send("healthy", "echo still-alive", "Enter");
			await expect.poll(() => session.read("healthy")).toContain("still-alive");
		} finally {
			worker.kill("SIGTERM");
			await done;
		}
	},
	20000,
);

test("shuts down cleanly if service state becomes unreadable and preserves the replacement", async () => {
	const { marker, done } = await startWorker();
	await writeFile(marker, "changed");
	expect(await done).toEqual([0, null]);
	expect(await readFile(marker, "utf8")).toBe("changed");
}, 10000);

test
	.skipIf(windows)
	.each([{ signals: ["SIGINT"] }, { signals: ["SIGTERM"] }, { signals: ["SIGINT", "SIGTERM"] }] as const)(
	"releases active viewers and the terminal endpoint on $signals",
	async ({ signals }) => {
		const { worker, session, marker, done } = await startWorker();
		await session.open("work");
		const viewer = await session.connect("work");
		try {
			for (const signal of signals) worker.kill(signal);
			for await (const chunk of viewer.output) expect(chunk.byteLength).toBeGreaterThan(0);
			expect(await done).toEqual([0, null]);
			expect(existsSync(marker)).toBe(false);
		} finally {
			viewer.detach();
		}
	},
	10000,
);

async function withService(handle: (socket: Socket) => void) {
	const { directory, session } = await project();
	const token = randomBytes(32).toString("hex");
	const peers = new Set<Socket>();
	const server = createServer((socket) => {
		peers.add(socket);
		socket.on("error", () => socket.destroy());
		socket.once("close", () => peers.delete(socket));
		handle(socket);
	});
	server.listen(socketLocation(token));
	await once(server, "listening");
	onTestFinished(async () => {
		for (const peer of peers) peer.destroy();
		const closed = once(server, "close");
		server.close();
		await closed;
	});
	serviceDirectory(directory, true);
	publish(directory, token);
	return session();
}
const ready = { instance: "a", offset: 0, end: 0, skipped: 0, columns: 100, rows: 30 };

test("validates the same cursor information for streamed and text terminal readers", async () => {
	let reply: object = {};
	const main = await withService((socket) =>
		socket.once("data", () => {
			send(socket, reply);
			socket.end();
		}),
	);
	const valid = {
		instance: "live",
		offset: 2,
		end: 6,
		skipped: 2,
		columns: 110,
		rows: 32,
		foreground: "program",
		text: "data",
	};
	for (const patch of [
		{ instance: "" },
		{ end: 1 },
		{ end: 1.5 },
		{ skipped: 3 },
		{ offset: -2 },
		{ columns: 0 },
		{ rows: 65536 },
	]) {
		reply = { ...valid, ...patch };
		await expect(main.connect("work")).rejects.toThrow(/terminal/i);
		await expect(main.observe("work")).rejects.toThrow(/terminal/i);
	}
	reply = { ...valid, foreground: "idle" };
	await expect(main.observe("work")).rejects.toThrow("Unexpected terminal observation");
	await expect(main.list()).rejects.toThrow("Unexpected terminal listing");
	reply = valid;
	expect(await main.observe("work")).toMatchObject({
		cursor: { instance: "live", offset: 6 },
		skipped: 2,
		text: "data",
	});
	await expect(main.connect("work", { instance: "live", offset: 1 })).rejects.toThrow(/terminal/i);
	reply = { text: "earlier service" };
	expect((await main.observe("work")).text).toBe("earlier service");
});

test("keeps an existing service directory and removes unpublished temporary descriptors", async () => {
	const { directory, marker } = await project();
	await mkdir(marker, { recursive: true });
	expect(() => publish(directory, randomBytes(32).toString("hex"))).toThrow();
	expect(await readdir(directory)).toEqual(["service"]);
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		removeServiceFile(directory);
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("terminal service file"));
	} finally {
		warning.mockRestore();
	}
	expect((await stat(marker)).isDirectory()).toBe(true);
});

test.each([
	["client", "Expected a named terminal."],
	["worker", "Start the terminal service from TerminalSessions."],
] as const)("rejects launching the %s without a session", async (target, message) => {
	const child = spawn(process.execPath, [terminalModule(target)]);
	let stderr = "";
	child.stderr.setEncoding("utf8").on("data", (text) => {
		stderr += text;
	});
	expect(await once(child, "close")).toEqual([1, null]);
	expect(stderr).toContain(message);
});

test("prevents a second launcher from claiming an unpublished service", async () => {
	const { directory, marker, session } = await project();
	serviceDirectory(directory, true);
	const owner = tryProcessLock(join(directory, "terminals.lock"));
	if (!owner) throw new Error("Missing test lock.");
	try {
		const contender = await startService(directory);
		expect(await contender.done).toEqual([0, null]);
		await expect(session().open("build")).rejects.toThrow("could not start");
		expect(existsSync(marker)).toBe(false);
	} finally {
		owner.release();
	}

	publish(directory, randomBytes(32).toString("hex"));
	await startService(directory);
	const live = session();
	await expect(live.connect("missing")).rejects.toThrow("No such terminal");
	await live.open("build");
	try {
		await expect(live.open("build")).rejects.toThrow("already open");
	} finally {
		await live.close("build");
	}
}, 15000);

test.skipIf(windows)("keeps named endpoints private on systems using filesystem sockets", async () => {
	const { directory, marker } = await project();
	serviceDirectory(directory, true);
	await writeFile(marker, "", { mode: 0o644 });
	const token = randomBytes(32).toString("hex");
	try {
		vi.stubGlobal("process", Object.create(process, { platform: { value: "darwin" } }));
		const path = socketLocation(token);
		expect(path).toMatch(/^\/tmp\/tome-shell-[a-f0-9]{40}$/);
		await writeFile(path, "", { flag: "wx" });
		try {
			clearStaleSocket(token);
			expect(existsSync(path)).toBe(false);
			clearStaleSocket(token);
		} finally {
			await rm(path, { force: true });
		}
		secureSocket(marker);
		expect((await stat(marker)).mode & 0o777).toBe(0o600);
		vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
		expect(socketLocation(token)).toBe(`\\\\.\\pipe\\${path.slice(5)}`);
	} finally {
		vi.unstubAllGlobals();
	}
});

test("rejects malformed, oversized and interrupted terminal status frames", async () => {
	let frame = "";
	const main = await withService((socket) => socket.once("data", () => socket.end(frame)));
	for (const invalid of ["[]\n", "{!}\n", '{"half":', "x".repeat(maxLine + 1)]) {
		frame = invalid;
		await expect(main.list()).rejects.toThrow();
	}
	frame = '{"names":["project"]}\n';
	expect(await main.list()).toEqual(["project"]);
});

test("streams input larger than the socket buffer without changing the order of chunks", async () => {
	const input = randomBytes(2 * 1024 * 1024 + 29);
	let count = 0;
	const bytes: Buffer[] = [];
	const done = Promise.withResolvers<void>();
	const service = await withService(async (socket) => {
		try {
			await receive(socket);
			send(socket, ready);
			while (count < input.length) {
				const { data } = await receive(socket);
				if (typeof data !== "string") throw new Error("Expected terminal input");
				const body = Buffer.from(data, "base64");
				bytes.push(body);
				count += body.length;
			}
			done.resolve();
		} catch (error) {
			done.reject(error);
		} finally {
			socket.end();
		}
	});
	const viewer = await service.connect("build");
	try {
		await Promise.all([viewer.write(input), done.promise]);
		expect(Buffer.concat(bytes).equals(input)).toBe(true);
	} finally {
		viewer.detach();
	}
});

test("cancels connection and blocked terminal writes immediately on disconnect", async () => {
	const shell = await withService((socket) =>
		socket.once("data", () => {
			socket.pause();
			send(socket, ready);
		}),
	);
	const controller = new AbortController();
	const read = shell.observe("build", undefined, controller.signal);
	const reason = new Error("Stopped the connection.");
	controller.abort(reason);
	await expect(read).rejects.toBe(reason);
	const viewer = await shell.connect("build");
	const input = viewer.write(Buffer.alloc(12 * 1024 * 1024));
	viewer.detach();
	await expect(input).rejects.toThrow("disconnected");
}, 3500);

test("surfaces an unavailable socket without overwriting the running service", async () => {
	const { directory, marker, session } = await project();
	const token = randomBytes(32).toString("hex");
	serviceDirectory(directory, true);
	publish(directory, token);
	const failure = Object.assign(new Error("Could not allocate a socket."), { code: "EMFILE" });
	const dial = vi.spyOn(Socket.prototype, "connect").mockImplementationOnce(function (this: Socket) {
		queueMicrotask(() => this.destroy(failure));
		return this;
	});
	try {
		await expect(session().open("work")).rejects.toBe(failure);
		expect(await readFile(marker, "utf8")).toBe(token);
	} finally {
		dial.mockRestore();
	}
});

test("retires the idle worker after a shell closes even when a viewer stopped reading", async () => {
	const { worker, session, marker, done } = await startWorker();
	await session.open("work");
	const viewer = await session.connect("work");
	try {
		await session.send("work", windows ? "echo final_bytes" : "printf 'final_%s\\n' bytes", "Enter");
		await expect.poll(() => session.read("work")).toContain("final_bytes");
		await session.close("work");
		await expect.poll(() => worker.exitCode, { timeout: 6500, interval: 100 }).toBe(0);
		expect(await done).toEqual([0, null]);
		expect(existsSync(marker)).toBe(false);
		const buffers: Buffer[] = [];
		for await (const bytes of viewer.output) buffers.push(Buffer.from(bytes));
		expect(Buffer.concat(buffers).toString()).toContain("final_bytes");
	} finally {
		viewer.detach();
	}
}, 12000);

test("bounds the wait for an incomplete client request and an unresponsive terminal worker", async () => {
	const { marker, done } = await startWorker();
	const stalled = await withService((socket) => socket.resume());
	const client = createConnection(socketLocation(await readFile(marker, "utf8")));
	try {
		const closed = once(client, "close");
		expect(() => send(client, { name: "x".repeat(maxLine) })).toThrow("Terminal request too large");
		client.write("{");
		await expect(stalled.list()).rejects.toThrow("Terminal service disconnected.");
		await closed;
		expect(client.bytesRead).toBe(0);
		expect(await done).toEqual([0, null]);
	} finally {
		client.destroy();
	}
}, 12000);

test.skipIf(windows)(
	"resizes a live shell from an attached terminal and flushes output on exit",
	async () => {
		const { session } = await startWorker();
		await session.open("work");
		const [command, ...args] = terminalCommand(session.attach("work"));
		if (!command) throw new Error("Missing terminal command");
		const viewer = spawn(command, args, { env: { ...process.env, TOME_PTY_COLS: "133", TOME_PTY_ROWS: "47" } });
		const closed = once(viewer, "close");
		let output = "";
		viewer.stdout.setEncoding("utf8").on("data", (chunk) => {
			output += chunk;
		});
		try {
			await expect.poll(async () => (await session.observe("work")).columns, { timeout: 6000 }).toBe(133);
			const paste = terminalInput(process.platform, 0, Buffer.from("stty size; printf 'end_%s\\n' ok; exit\r"));
			if (!paste) throw new Error("Missing terminal input");
			viewer.stdin.write(paste);
			await closed;
			expect(output).toContain("47 133");
			expect(output).toContain("end_ok");
			expect(await session.list()).toEqual([]);
		} finally {
			if (viewer.exitCode === null && viewer.signalCode === null) viewer.kill();
			await closed;
		}
	},
	15000,
);

test.skipIf(windows)(
	"retires a broken terminal bridge even if it ignores the first shutdown signal",
	async () => {
		const { directory } = await startWorker();
		await writeFile(
			join(directory, "python3"),
			"#!/bin/sh\ntrap '' TERM\nexec 0<&-\necho ready\nexec /bin/sleep 30\n",
			{ mode: 0o700 },
		);
		const shell = new TerminalSessions({ directory, cwd: directory, scope: "broken", env: { PATH: directory } });
		await shell.open("test");
		try {
			await expect.poll(() => shell.read("test")).toBe("ready");
			await expect(shell.send("test", "hello")).rejects.toThrow("Terminal action failed");
			await expect.poll(() => shell.list(), { timeout: 4200, interval: 100 }).toEqual([]);
		} finally {
			if ((await shell.list()).length) await shell.close("test");
		}
	},
	12000,
);

test.skipIf(windows)(
	"drops a stalled viewer but lets it reconnect to the most recent command output",
	async () => {
		const { session } = await startWorker();
		await session.open("test");
		const viewer = await session.connect("test");
		try {
			await session.send("test", 'python3 -c \'print("x"*16*1024*1024); print("END_"+"flood")\'', "Enter");
			// Wait for the producer, not a minimum PTY throughput on the test machine.
			await expect
				.poll(async () => (await session.read("test", 2)).includes("END_flood"), {
					timeout: 30_000,
					interval: 200,
				})
				.toBe(true);
			let read = viewer.offset;
			for await (const bytes of viewer.output) read += bytes.byteLength;
			viewer.resize(110, 40);
			await expect(viewer.write(Buffer.from("hello"))).rejects.toThrow("disconnected");
			const latest = await session.observe("test", { instance: viewer.instance, offset: read });
			expect(latest.skipped).toBeGreaterThan(0);
			expect(latest.cursor.offset).toBeGreaterThanOrEqual(16 * 1024 * 1024);
			expect(latest.text).toContain("END_flood");
			const replay = await session.connect("test", latest.cursor);
			try {
				expect(replay.instance).toBe(viewer.instance);
				await replay.write(Buffer.from("printf 'NEXT_%s\\n' active\r"));
				await expect.poll(() => session.read("test")).toContain("NEXT_active");
			} finally {
				replay.detach();
			}
		} finally {
			viewer.detach();
			await session.close("test");
		}
	},
	45_000,
);

test.each(["consume", "disconnect"])(
	"a terminal attach client handles a slow output pipe on %s",
	async (mode) => {
		const payload = Buffer.alloc(2 * 1024 * 1024, 46);
		const service = await withService((socket) => {
			socket.once("data", () => {
				send(socket, ready);
				socket.end(payload);
			});
		});
		const [command, ...args] = service.attach("build");
		if (!command) throw new Error("Missing client");
		const client = spawn(command, args);
		const exit = once(client, "close");
		let errors = "";
		client.stderr.setEncoding("utf8").on("data", (part) => {
			errors += part;
		});
		try {
			if (mode === "disconnect") client.stdout.destroy();
			else {
				await once(client.stdout, "readable");
				const chunks: Buffer[] = [];
				for await (const data of client.stdout) chunks.push(Buffer.from(data));
				expect(Buffer.concat(chunks).equals(payload)).toBe(true);
			}
			expect(await exit, errors).toEqual([0, null]);
			expect(errors).not.toMatch(/uncaught|error:/i);
		} finally {
			client.kill();
			await exit;
		}
	},
	10000,
);
