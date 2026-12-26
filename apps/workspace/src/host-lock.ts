import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	openSync,
	lstatSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareDataDirectory } from "./security.js";
import { systemErrorCode } from "./system-error.js";

export interface ServerLock {
	release(): void;
}

function liveProcess(pid: number) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return systemErrorCode(error) === "EPERM";
	}
}

function checkLockFile(path: string) {
	const info = lstatSync(path, { throwIfNoEntry: false });
	if (info && (!info.isFile() || info.nlink !== 1)) throw new Error(`Expected a private regular lock file at ${path}`);
	return info;
}

function readMarker(path: string) {
	if (!checkLockFile(path)) return;
	return readFileSync(path, {
		encoding: "utf8",
		flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	});
}

// The SQLite lock supersedes timestamped markers. Older hosts wrote only a PID and port.
function checkLegacyOwner(path: string) {
	const marker = readMarker(path);
	if (!marker) return;
	let previous: unknown;
	try {
		previous = JSON.parse(marker);
	} catch (error) {
		if (error instanceof SyntaxError) return;
		throw error;
	}
	if (!previous || typeof previous !== "object" || !("pid" in previous) || typeof previous.pid !== "number") return;
	if (
		"startedAt" in previous &&
		typeof previous.startedAt === "string" &&
		Number.isFinite(Date.parse(previous.startedAt))
	)
		return;
	if (previous.pid !== process.pid && liveProcess(previous.pid)) {
		const port = "port" in previous && typeof previous.port === "number" ? previous.port : "unknown";
		throw new Error(`tome is already running (PID ${previous.pid}, port ${port}). Stop the running instance first.`);
	}
}

function removeMarker(path: string, expected?: string) {
	try {
		if (expected === undefined || readMarker(path) === expected) unlinkSync(path);
	} catch (error) {
		if (systemErrorCode(error) !== "ENOENT") process.emitWarning(`Could not remove server.lock: ${String(error)}`);
	}
}

export function acquireServerLock(directory: string, port: number): ServerLock {
	const dataDir = prepareDataDirectory(directory);
	// SQLite releases this lock on process exit. It never locks the application database.
	const owner = join(dataDir, "owner.sqlite");
	checkLockFile(owner);
	const guard = new DatabaseSync(owner);
	const path = join(dataDir, "server.lock");
	const marker = JSON.stringify({ pid: process.pid, port, startedAt: new Date().toISOString() });
	try {
		guard.exec("BEGIN IMMEDIATE");
		checkLegacyOwner(path);
		const temporary = `${path}.${randomUUID()}`;
		const file = openSync(temporary, "wx", 0o600);
		try {
			try {
				writeFileSync(file, marker);
			} finally {
				closeSync(file);
			}
			renameSync(temporary, path);
		} catch (error) {
			removeMarker(temporary);
			throw error;
		}
	} catch (error) {
		guard.close();
		if (error instanceof Error && "errcode" in error && error.errcode === 5)
			throw new Error("tome is already running in this data directory.");
		throw error;
	}
	let released = false;
	return {
		release() {
			if (released) return;
			released = true;
			removeMarker(path, marker);
			guard.close();
		},
	};
}
