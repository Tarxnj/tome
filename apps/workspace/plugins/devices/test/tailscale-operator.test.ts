import { userInfo } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { operatorSetup, requestOperator } from "../server/tailscale-operator.js";

const { run, path, executable } = vi.hoisted(() => ({
	run: vi.fn(),
	path: vi.fn(),
	executable: vi.fn(),
}));

vi.mock("../../../src/executables.js", () => ({ findOnPath: path, executable }));
vi.mock("node:child_process", async () => {
	const { promisify } = await import("node:util");
	return {
		execFile: Object.assign(
			() => {
				throw new Error("Unexpected subprocess in operator test");
			},
			{ [promisify.custom]: run },
		),
	};
});

describe.skipIf(process.platform !== "linux")("Linux Tailscale approval", () => {
	const prefs = { stdout: '{"WantRunning":true}' };
	beforeEach(() => {
		vi.stubEnv("WAYLAND_DISPLAY", "test-display");
		vi.stubEnv("DISPLAY", "");
		vi.stubEnv("USER", "untrusted");
		path.mockReturnValue("/usr/bin/tailscale");
		executable.mockReturnValue(true);
		run.mockResolvedValue(prefs);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetAllMocks();
	});

	it("uses the system binaries and the host account for an explicit request", async () => {
		expect(await operatorSetup()).toBe("prompt");
		expect(run).toHaveBeenCalledExactlyOnceWith("/usr/bin/tailscale", ["debug", "prefs"], expect.any(Object));
		const { signal } = new AbortController();
		expect(await requestOperator(signal)).toBe("approved");
		expect(run).toHaveBeenLastCalledWith(
			"/usr/bin/pkexec",
			["--disable-internal-agent", "/usr/bin/tailscale", "set", `--operator=${userInfo().username}`],
			{ env: { PATH: "/usr/bin:/bin" }, signal, timeout: 60_000 },
		);
	});

	it("rechecks the operator before asking Linux and leaves an assigned account alone", async () => {
		expect(await operatorSetup()).toBe("prompt");
		run.mockResolvedValueOnce({ stdout: '{"WantRunning":true,"OperatorUser":"other"}' });
		expect(await requestOperator(new AbortController().signal)).toBeUndefined();
		run.mockResolvedValueOnce({ stdout: "{}" }).mockRejectedValueOnce(new Error("private settings"));
		expect(await operatorSetup()).toBeUndefined();
		expect(await operatorSetup()).toBeUndefined();
		expect(run.mock.calls.every(([program]) => program === "/usr/bin/tailscale")).toBe(true);
	});

	it("keeps the manual path for a non-system CLI, a headless host or a dismissed prompt", async () => {
		path.mockReturnValueOnce("/custom/tailscale");
		expect(await operatorSetup()).toBe("terminal");
		expect(run).not.toHaveBeenCalled();
		vi.stubEnv("WAYLAND_DISPLAY", "");
		expect(await operatorSetup()).toBe("terminal");
		vi.stubEnv("DISPLAY", ":1");
		executable.mockReturnValueOnce(false);
		expect(await operatorSetup()).toBe("terminal");
		run.mockResolvedValueOnce(prefs).mockRejectedValueOnce(new Error("private details"));
		expect(await requestOperator(new AbortController().signal)).toBe("terminal");
		const count = run.mock.calls.length;
		expect(await requestOperator(AbortSignal.abort())).toBeUndefined();
		expect(run).toHaveBeenCalledTimes(count);
	});
});
