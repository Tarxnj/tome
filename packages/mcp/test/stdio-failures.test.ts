import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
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
		child.emit("close");
		await transport.close();
		expect(closed).toHaveBeenCalledTimes(1);
		expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
		expect(failures).toEqual([
			"pipe closed",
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
