import { fork } from "node:child_process";
import { once } from "node:events";
import { linkSync, writeFileSync, rmSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, onTestFinished } from "vitest";
import { tryProcessLock, processLockHeld } from "@tome/spine/sqlite/node";

function files() {
	const dir = mkdtempSync(join(tmpdir(), "spine-lock-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	return { dir, file: join(dir, "owner.sqlite") };
}
it("finds a live owner without treating an old file as proof of ownership", () => {
	const { file, dir } = files();
	expect(processLockHeld(file)).toBe(false);
	expect(existsSync(file)).toBe(false);
	const owner = tryProcessLock(file);
	expect(owner).toBeDefined();
	try {
		expect(processLockHeld(file)).toBe(true);
		expect(tryProcessLock(file)).toBeUndefined();
	} finally {
		owner?.release();
		owner?.release();
	}
	expect(processLockHeld(file)).toBe(false);
	expect(() => tryProcessLock(dir)).toThrow("private regular");
	expect(() => tryProcessLock(":memory:")).toThrow();
	const alias = join(dir, "other");
	linkSync(file, alias);
	expect(() => tryProcessLock(alias)).toThrow("private regular");
	rmSync(alias);
	writeFileSync(file, "not a database");
	expect(() => tryProcessLock(file)).toThrow();
});
it("releases ownership even if the worker exits without cleanup", async () => {
	const { file } = files();
	const child = fork(new URL("./fixtures/own-directory.mjs", import.meta.url), [file], { execArgv: [], silent: true });
	const closed = once(child, "exit");
	try {
		const [acquired] = await once(child, "message", { signal: AbortSignal.timeout(5000) });
		expect(acquired).toBe(true);
		expect(processLockHeld(file)).toBe(true);
	} finally {
		child.kill("SIGKILL");
		await closed;
	}
	const next = tryProcessLock(file);
	expect(next).toBeDefined();
	next?.release();
});
