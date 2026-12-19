import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface ServerLock {
	release(): void;
}

function liveProcess(pid: number) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error instanceof Error && "code" in error && error.code === "EPERM";
	}
}

export function acquireServerLock(dataDir: string, port: number): ServerLock {
	mkdirSync(dataDir, { recursive: true, mode: 0o700 });
	// SQLite releases this lock on process exit. It never locks the application database.
	const guard = new DatabaseSync(join(dataDir, "owner.sqlite"));
	const path = join(dataDir, "server.lock");
	const marker = JSON.stringify({ pid: process.pid, port, startedAt: new Date().toISOString() });
	try {
		guard.exec("BEGIN IMMEDIATE");
		// The SQLite lock supersedes timestamped markers. Older hosts wrote only a PID and port.
		let previous: { pid?: number; port?: number; startedAt?: string } | undefined;
		try {
			previous = JSON.parse(readFileSync(path, "utf8"));
		} catch (error) {
			if (!(error instanceof SyntaxError) && !(error instanceof Error && "code" in error && error.code === "ENOENT"))
				throw error;
		}
		const timestamped = typeof previous?.startedAt === "string" && Number.isFinite(Date.parse(previous.startedAt));
		if (previous?.pid && !timestamped && previous.pid !== process.pid && liveProcess(previous.pid))
			throw new Error(
				`tome is already running (PID ${previous.pid}, port ${previous.port ?? "unknown"}). Stop the running instance first.`,
			);
		writeFileSync(path, marker, { mode: 0o600 });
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
			try {
				if (readFileSync(path, "utf8") === marker) unlinkSync(path);
			} catch (error) {
				if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
					process.emitWarning(String(error));
			} finally {
				guard.close();
			}
		},
	};
}
