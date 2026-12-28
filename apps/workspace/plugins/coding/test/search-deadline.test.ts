import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

async function searchInProcess(mode: string, action = "timeout"): Promise<unknown> {
	const root = mkdtempSync(join(tmpdir(), "tome-search-deadline-"));
	writeFileSync(join(root, "sample.txt"), `${"a".repeat(100_000)}X`);
	const child = fork(new URL("./fixtures/search-deadline.mjs", import.meta.url), [root, mode, action], {
		execArgv: ["--import", "tsx"],
		stdio: ["ignore", "ignore", "inherit", "ipc"],
	});
	const exited = once(child, "exit");
	const receive = () =>
		Promise.race([
			once(child, "message", { signal: AbortSignal.timeout(10_000) }),
			exited.then(([code]) => {
				throw Error(`Search process exited before returning a result (${code})`);
			}),
		]);
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		expect((await receive())[0]).toBe("ready");
		const result = await Promise.race([
			receive(),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(Error("Search did not finish within its deadline")), 4_000);
			}),
		]);
		return result[0];
	} finally {
		clearTimeout(timer);
		child.kill("SIGKILL");
		await exited;
		rmSync(root, { recursive: true, force: true });
	}
}

const modes = process.platform === "win32" ? ["local"] : ["local", "remote"];

it.each(modes)("bounds expensive %s grep patterns without blocking other work", async (mode) => {
	const result = await searchInProcess(mode);
	expect(result).toMatchObject({ text: expect.stringContaining("Search incomplete"), ticks: expect.any(Number) });
	expect(result).toHaveProperty("text", expect.stringContaining("pattern"));
	expect(result).toHaveProperty(
		"ticks",
		expect.toSatisfy((ticks: number) => ticks > 0),
	);
});

it.each(modes)("cancels an expensive %s grep pattern", async (mode) => {
	expect(await searchInProcess(mode, "cancel")).toHaveProperty("error", "Search cancelled by the caller");
});
