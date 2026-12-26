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
