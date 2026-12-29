import * as childProcess from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import { SshMachine } from "../src/node/ssh.ts";
import { releaseSsh } from "../src/node/ssh-access.ts";

vi.mock("node:child_process", async (original) => {
	const mod = await original<typeof childProcess>();
	return { ...mod, spawn: vi.fn(mod.spawn) };
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.mocked(childProcess.spawn).mockReset();
});

it.skipIf(process.platform === "win32")(
	"reaps a stalled local SSH client even if it ignores the timeout signal",
	async () => {
		const native = await vi.importActual<typeof childProcess>("node:child_process");
		const child = native.spawn(process.execPath, [
			"-e",
			`
	process.on("SIGTERM",()=>process.stdout.write("late response"));
	console.log("listening");
	setInterval(()=>{},5000);
	`,
		]);
		const exit = once(child, "close");
		try {
			await once(child.stdout, "data");
			vi.mocked(childProcess.spawn).mockReturnValueOnce(child);
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			const ssh = new SshMachine({ host: "dev" });
			const pending = ssh.exec("status");
			const rejection = expect(pending).rejects.toThrow("SSH operation timed out");
			await vi.advanceTimersByTimeAsync(120000);
			await rejection;
			expect(child.killed).toBe(true);
			await vi.advanceTimersByTimeAsync(3000);
			expect(await Promise.race([exit, delay(1000, "still running", { ref: false })])).toEqual([null, "SIGKILL"]);
		} finally {
			child.kill("SIGKILL");
			await exit;
		}
	},
);

it("reports a cleanup failure without disclosing temporary paths", async () => {
	const notify = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	releaseSsh({
		close: async () => {
			throw new Error("Cannot remove /private/temporary");
		},
	});
	await Promise.resolve();
	expect(notify).toHaveBeenCalledWith("Could not clean up temporary SSH authentication files.");
});

it("cancels an SSH command if the owner disconnects as the client starts", async () => {
	const owner = new AbortController();
	const native = await vi.importActual<typeof childProcess>("node:child_process");
	const child = native.spawn(process.execPath, ["-e", "process.stdin.resume()"]);
	const closed = once(child, "close");
	try {
		vi.mocked(childProcess.spawn).mockImplementationOnce(() => {
			owner.abort();
			return child;
		});
		const machine = new SshMachine({ host: "dev", signal: owner.signal });
		await expect(machine.exec("status")).rejects.toMatchObject({ name: "AbortError" });
		expect(child.killed).toBe(true);
	} finally {
		if (!child.killed) child.kill();
		await closed;
	}
});
