import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

function worker(args: readonly string[]) {
	const script = fileURLToPath(new URL("./fixtures/after-run-worker.ts", import.meta.url));
	const child = spawn(process.execPath, ["--conditions=source", script, ...args], {
		stdio: ["ignore", "pipe", "pipe"],
	});
	let stdout = "";
	let stderr = "";
	const waiters = new Map<string, (line: string) => void>();
	child.stdout.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		stdout += chunk;
		for (const [prefix, accept] of waiters) {
			const line = stdout.split("\n").find((value) => value.startsWith(prefix));
			if (line) {
				waiters.delete(prefix);
				accept(line.slice(prefix.length));
			}
		}
	});
	child.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
	const line = (prefix: string) =>
		new Promise<string>((resolve, reject) => {
			const existing = stdout.split("\n").find((value) => value.startsWith(prefix));
			if (existing) {
				resolve(existing.slice(prefix.length));
				return;
			}
			const timer = setTimeout(() => {
				reject(new Error(`Missing ${prefix}; stderr=${stderr}; stdout=${stdout}`));
			}, 15_000);
			waiters.set(prefix, (value) => {
				clearTimeout(timer);
				resolve(value);
			});
		});
	return { child, exited, line };
}

it("keeps a settled answer busy across SIGKILL during afterRun and hands queued work over once", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-after-run-kill-"));
	const databasePath = join(directory, "session.sqlite");
	const logPath = join(directory, "hooks.log");
	const metadataPath = join(directory, "metadata.json");
	const first = worker(["start", databasePath, logPath, metadataPath]);
	let second: ReturnType<typeof worker> | undefined;
	try {
		writeFileSync(metadataPath, await first.line("READY:"));
		first.child.kill("SIGKILL");
		await first.exited;
		second = worker(["resume", databasePath, logPath, metadataPath]);
		const result = JSON.parse(await second.line("DONE:"));
		expect(await second.exited).toBe(0);
		expect(result.original).toMatchObject({ status: "done", settlement: { status: "done" } });
		expect(result.following).toMatchObject({ status: "done", settlement: { status: "done" } });
		expect(result.original.settlement.answerEntryId).not.toBe(result.following.settlement.answerEntryId);
		expect(result.providerCalls).toBe(1);
		expect(result.active).toBeUndefined();
		expect(result.entries.filter((entry: { kind: string }) => entry.kind === "tome.assistant")).toHaveLength(2);
		expect(readFileSync(logPath, "utf8").trim().split("\n")).toEqual(["start", "resume", "resume"]);
	} finally {
		first.child.kill("SIGKILL");
		second?.child.kill("SIGKILL");
		await Promise.all([first.exited, second?.exited]);
		rmSync(directory, { recursive: true, force: true });
	}
});
