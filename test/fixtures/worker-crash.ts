import assert from "node:assert/strict";
import { writeSync } from "node:fs";

const marker = "Worker reached forced termination";

export function crashWorker(): never {
	writeSync(2, `${marker}\n`);
	process.kill(process.pid, "SIGKILL");
	throw new Error("Worker survived forced termination");
}

export function assertWorkerCrash(code: number | null, signal: NodeJS.Signals | null, stderr: string): void {
	assert.ok(stderr.trimEnd().endsWith(marker), stderr);
	// Windows reports a self-terminated worker as exit code 1.
	assert.deepEqual([code, signal], process.platform === "win32" ? [1, null] : [null, "SIGKILL"], stderr);
}
