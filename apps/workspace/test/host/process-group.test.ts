import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { killProcessGroup } from "../../src/process-group.js";

const execute = vi.hoisted(() =>
	vi.fn<(file: string, args: string[], options: object, complete: (error: Error | null) => void) => void>(),
);
vi.mock("node:child_process", () => ({ execFile: execute }));

it("waits for Windows to release the child tree and ignores only an already-closed process", async () => {
	const platform = Object.getOwnPropertyDescriptor(process, "platform");
	if (!platform) throw new Error("Missing platform");
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const root = join("C:", "Test");
	try {
		vi.stubEnv("SystemRoot", root);
		Object.defineProperty(process, "platform", { ...platform, value: "win32" });
		for (const invalid of [undefined, NaN, 0, 1, -3, 4.1]) expect(killProcessGroup(invalid)).toBeUndefined();
		expect(execute).not.toHaveBeenCalled();
		for (const code of [0, 128, 1]) {
			const finished = vi.fn();
			const stop = Promise.resolve(killProcessGroup(5321)).then(finished);
			expect(execute).toHaveBeenLastCalledWith(
				join(root, "System32", "taskkill.exe"),
				["/F", "/T", "/PID", "5321"],
				{ windowsHide: true, timeout: 5000 },
				expect.any(Function),
			);
			await Promise.resolve();
			expect(finished).not.toHaveBeenCalled();
			const call = execute.mock.calls.at(-1);
			if (!call) throw new Error("Missing completion callback");
			call[3](code ? Object.assign(new Error("cannot stop"), { code }) : null);
			await stop;
			expect(finished).toHaveBeenCalledOnce();
		}
		expect(warning).toHaveBeenCalledOnce();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("process tree"));
	} finally {
		Object.defineProperty(process, "platform", platform);
		warning.mockRestore();
		vi.unstubAllEnvs();
	}
});
