import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { McpClient } from "../src/client.ts";
import { StdioMcpTransport } from "../src/stdio.ts";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (original) => ({
	...(await original<typeof import("node:child_process")>()),
	spawn,
}));

it("reports pipe and signal errors and still closes exactly once after escalation", async () => {
	const signals: string[] = [];
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		exitCode: null,
		signalCode: null,
		killed: false,
		kill(signal: string) {
			signals.push(signal);
			throw new Error(`denied ${signal}`);
		},
	});
	spawn.mockReturnValueOnce(child);
	const transport = new StdioMcpTransport({ command: "local" });
	const failures: string[] = [];
	transport.onerror = (error) => failures.push(error.message);
	const closed = vi.fn();
	transport.onclose = closed;
	const ready = transport.start();
	child.emit("spawn");
	await ready;
	child.stdin.emit("error", new Error("pipe closed"));
	child.stdout.emit("error", new Error("lost output"));
	child.stderr.emit("error", new Error("lost diagnostics"));
	child.emit("error", new Error("server interrupted"));
	vi.spyOn(child.stdin, "end").mockImplementationOnce(() => {
		throw new Error("could not finish writing");
	});
	vi.useFakeTimers();
	try {
		const stop = transport.close();
		child.emit("error", new Error("stale process error"));
		expect(signals).toEqual(["SIGTERM"]);
		expect(closed).not.toHaveBeenCalled();
		await vi.runAllTimersAsync();
		await stop;
		expect(child.stdout.destroyed).toBe(true);
		expect(child.stderr.destroyed).toBe(true);
		child.emit("close");
		await transport.close();
		expect(closed).toHaveBeenCalledTimes(1);
		expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
		expect(failures).toEqual([
			"pipe closed",
			"lost output",
			"lost diagnostics",
			"server interrupted",
			"could not finish writing",
			"denied SIGTERM",
			"denied SIGKILL",
		]);
	} finally {
		vi.useRealTimers();
		vi.restoreAllMocks();
	}
});

it.each(["host failure", ...(process.platform === "win32" ? [] : ["exit before pipes close"]), "explicit stop"])(
	"drains a detached process group once on %s",
	async (cause) => {
		class HostTransport extends StdioMcpTransport {
			active() {
				return this.running;
			}
		}
		const child = Object.assign(new EventEmitter(), {
			stdin: new PassThrough(),
			stdout: new PassThrough(),
			stderr: new PassThrough(),
			pid: 4321,
			exitCode: cause === "exit before pipes close" ? 1 : null,
			signalCode: null,
			killed: false,
			kill: vi.fn(() => {
				child.emit("close");
				return true;
			}),
		});
		const stopProcessGroup = vi.fn(async () => {
			if (cause === "host failure") throw Error("group failed");
		});
		spawn.mockReturnValueOnce(child);
		const transport = new HostTransport({ command: "local", ignoreNonRpcOutput: true, stopProcessGroup });
		const errors: string[] = [];
		transport.onerror = (error) => errors.push(error.message);
		const ready = transport.start();
		child.emit("spawn");
		await ready;
		expect(transport.active()).toBe(true);
		child.stdout.write('{"jsonrpc":"2.0","id":1,"method":7}\n');
		if (cause === "exit before pipes close") {
			child.emit("exit", 1);
		}
		await transport.close();
		expect(transport.active()).toBe(false);
		expect(child.stdout.destroyed).toBe(true);
		expect(child.stderr.destroyed).toBe(true);
		expect(stopProcessGroup).toHaveBeenCalledExactlyOnceWith(4321);
		expect(errors[0]).toMatch(/Invalid JSON-RPC/);
		if (cause === "host failure") {
			expect(errors[1]).toBe("group failed");
			expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGTERM");
		} else expect(child.kill).not.toHaveBeenCalled();
	},
);

it.skipIf(process.platform === "win32")("waits for group cleanup after a server exits on its own", async () => {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		pid: 4321,
		exitCode: 1,
	});
	spawn.mockReturnValueOnce(child);
	const drained = Promise.withResolvers<void>();
	const transport = new StdioMcpTransport({ command: "local", stopProcessGroup: () => drained.promise });
	const client = new McpClient({ transport });
	const ready = transport.start();
	child.emit("spawn");
	await ready;
	child.emit("exit", 1);
	child.emit("close", 1);
	let closed = false;
	const stop = client.close().then(() => {
		closed = true;
	});
	try {
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(closed).toBe(false);
	} finally {
		drained.resolve();
		await stop;
	}
	expect(closed).toBe(true);
});

function command() {
	const child = Object.assign(new EventEmitter(), {
		pid: 28,
		exitCode: 0,
		signalCode: null,
		killed: false,
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
	});
	spawn.mockReturnValueOnce(child);
	return child;
}

it("drops obsolete lines and errors when the message handler closes the process", async () => {
	const child = command();
	const stopProcessGroup = vi.fn();
	const transport = new StdioMcpTransport({ command: "local", cwd: process.cwd(), stopProcessGroup });
	const ready = transport.start();
	child.emit("spawn");
	await ready;
	await transport.start();
	expect(spawn).toHaveBeenLastCalledWith("local", [], expect.objectContaining({ cwd: process.cwd() }));
	child.stderr.write("partial");
	expect(transport.stderr).toBe("partial");
	vi.spyOn(child.stdin, "write").mockImplementationOnce((_data, ...tail) => {
		const callback = tail.at(-1);
		if (typeof callback === "function") callback(new Error("broken pipe"));
		return false;
	});
	await expect(transport.send({ jsonrpc: "2.0", method: "ping" })).rejects.toThrow("broken pipe");
	const messages: unknown[] = [];
	transport.onmessage = (message) => {
		messages.push(message);
		void transport.close();
	};
	const line = '{"jsonrpc":"2.0","method":"tick"}\n';
	child.stdout.write(line + line);
	child.stdout.emit("data", line);
	child.emit("exit");
	await transport.close();
	expect(messages).toHaveLength(1);
	expect(stopProcessGroup).toHaveBeenCalledTimes(process.platform === "win32" ? 0 : 1);
});

it("permits an error observer to disconnect a faulty stream before automatic cleanup", async () => {
	const child = command();
	const transport = new StdioMcpTransport({ command: "local", maxMessageBytes: 3 });
	const closed = vi.fn();
	transport.onclose = closed;
	transport.onerror = () => {
		void transport.close();
	};
	const ready = transport.start();
	child.emit("spawn");
	await ready;
	child.stdout.write("overflow");
	await transport.close();
	expect(transport.lastError).toContain("3 bytes");
	expect(closed).toHaveBeenCalledOnce();
});

it("does not let a late spawn error overwrite a replacement's diagnostics", async () => {
	const child = command();
	const transport = new StdioMcpTransport({ command: "local" });
	const start = transport.start();
	await transport.close();
	const second = command();
	const opening = transport.start();
	second.emit("spawn");
	await opening;
	second.emit("close", null);
	child.emit("error", new Error("spawn failed"));
	await expect(start).rejects.toThrow("spawn failed");
	expect(transport.lastError).toBe("MCP process exited with code unknown");
});

it("does not terminate an already exited Windows process group", async () => {
	const previous = Object.getOwnPropertyDescriptor(process, "platform");
	if (!previous) throw new Error("Missing platform");
	const child = command();
	const stopProcessGroup = vi.fn();
	try {
		Object.defineProperty(process, "platform", { value: "win32" });
		const transport = new StdioMcpTransport({ command: "group", stopProcessGroup });
		const start = transport.start();
		child.emit("spawn");
		await start;
		await transport.close();
		expect(stopProcessGroup).not.toHaveBeenCalled();
	} finally {
		Object.defineProperty(process, "platform", previous);
	}
});
