import { lstatSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface ProcessLock {
	release(): void;
}
function lockFile(path: string) {
	if (!isAbsolute(path)) throw new Error("Use an absolute path for a process lock.");
	const entry = lstatSync(path, { throwIfNoEntry: false });
	if (entry && (!entry.isFile() || entry.nlink !== 1))
		throw new Error(`Expected a private regular lock file at ${path}`);
	return entry;
}

/** Use a dedicated file in a private directory. Never unlink it while an owner may still exist. */
export function tryProcessLock(path: string, mode: "writer" | "exclusive" = "writer"): ProcessLock | undefined {
	try {
		return acquireProcessLock(path, mode);
	} catch (error) {
		if (error instanceof Error && "errcode" in error && error.errcode === 5) return;
		throw error;
	}
}

export function acquireProcessLock(path: string, mode: "writer" | "exclusive"): ProcessLock {
	lockFile(path);
	const db = new DatabaseSync(path, { timeout: 0 });
	try {
		db.exec(mode === "exclusive" ? "BEGIN EXCLUSIVE" : "BEGIN IMMEDIATE");
	} catch (error) {
		db.close();
		throw error;
	}
	let held = true;
	return {
		release() {
			if (!held) return;
			held = false;
			db.close();
		},
	};
}

/** A point-in-time diagnostic. To start work, acquire the lock directly. */
export function processLockHeld(path: string) {
	if (!lockFile(path)) return false;
	const lock = tryProcessLock(path);
	if (!lock) return true;
	lock.release();
	return false;
}
