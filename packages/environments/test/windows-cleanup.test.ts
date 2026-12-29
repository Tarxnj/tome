import { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { terminate } from "../src/node/process-tree.ts";

const captured = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
	...(await original<typeof import("node:child_process")>()),
	spawn: captured.spawn,
}));

it.each(["EBADF", "ESRCH", "EPERM"])("starts Windows tree cleanup and contains a %s fallback error", (code) => {
	captured.spawn.mockClear();
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const killer = new EventEmitter();
	captured.spawn.mockReturnValue(killer);
	const child = new ChildProcess();
	Object.defineProperty(child, "pid", { value: 42 });
	const kill = vi.spyOn(child, "kill").mockImplementation(() => {
		throw Object.assign(new Error("Handle closed during cleanup"), { code });
	});
	const platform = Object.getOwnPropertyDescriptor(process, "platform");
	if (!platform) throw new Error("Missing process platform");
	try {
		Object.defineProperty(process, "platform", { value: "win32" });
		terminate(child);
	} finally {
		Object.defineProperty(process, "platform", platform);
	}
	expect(captured.spawn).toHaveBeenCalledExactlyOnceWith(
		expect.stringMatching(/System32[\\/]taskkill\.exe$/),
		["/F", "/T", "/PID", "42"],
		{ stdio: "ignore", detached: true, windowsHide: true },
	);
	try {
		expect(() => killer.emit("error", new Error("Unavailable"))).not.toThrow();
		expect(killer.listenerCount("error")).toBe(0);
		killer.emit("exit", 1);
		expect(kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
		if (code === "EPERM") expect(warn).toHaveBeenCalledWith(expect.stringContaining("Handle closed during cleanup"));
		else expect(warn).not.toHaveBeenCalled();
	} finally {
		warn.mockRestore();
		kill.mockRestore();
	}
});

it.each(["spawn", "event", "exit", "success"])("checks the direct kill fallback after taskkill %s", (mode) => {
	const child = new ChildProcess();
	Object.defineProperty(child, "pid", { value: 4200 });
	const kill = vi.spyOn(child, "kill").mockReturnValue(true);
	const killer = new EventEmitter();
	captured.spawn.mockImplementation(() => {
		if (mode === "spawn") throw new Error("unavailable");
		return killer;
	});
	const platform = Object.getOwnPropertyDescriptor(process, "platform");
	if (!platform) throw new Error("Missing process platform");
	try {
		Object.defineProperty(process, "platform", { value: "win32" });
		terminate(child);
		if (mode === "event") killer.emit("error", new Error("unavailable"));
		if (mode === "exit") killer.emit("exit", 1);
		if (mode === "success") killer.emit("exit", 0);
		if (mode === "success") expect(kill).not.toHaveBeenCalled();
		else expect(kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
	} finally {
		Object.defineProperty(process, "platform", platform);
		kill.mockRestore();
	}
});
