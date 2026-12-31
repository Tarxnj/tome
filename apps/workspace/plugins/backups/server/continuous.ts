import { readWorkspaceKey } from "../../../src/storage/workspace-key.js";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import { Type, type Static } from "typebox";
import { pruneReplicas, readReplica, verifyReplica, writeReplica, type ReplicaFile } from "@tome/kit/backup/node";
import { backupNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { parseJson } from "@tome/kit/json";
import { readSchema, type RecoveryAction, type RecoveryStatus } from "@tome/shared";
import { isPathInside } from "../../../src/security.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { readStableFile } from "@tome/kit/files";
import { systemErrorCode } from "../../../src/system-error.js";
import { worktreeLinks } from "./restore-worktrees.js";
import { replicaFolder } from "./restore.js";
import { portableEntries, inspectSnapshot } from "./workspace-copy.js";

const settings = Type.Object({
	writer: Type.String({ minLength: 1 }),
	directory: Type.Union([Type.String(), Type.Null()]),
});
type Preferences = Static<typeof settings>;
const changedFile = "A workspace file changed. Try the backup again.";

async function load(path: string) {
	try {
		return readSchema(settings, parseJson((await readStableFile(path, 1)).toString()));
	} catch (error) {
		if (systemErrorCode(error) === "ENOENT") return { writer: randomUUID(), directory: null };
		throw error;
	}
}
export async function persistBackupOptions(path: string, value: object) {
	const tmp = `${path}.${randomUUID()}`;
	try {
		await writeFile(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx", flush: true });
		await rename(tmp, path);
	} finally {
		await rm(tmp, { force: true });
	}
}

async function* entries(root: string, path: string, optional = false): AsyncGenerator<ReplicaFile> {
	const source = join(root, path);
	const entry = await lstat(source, { bigint: true }).catch((error) => {
		if (optional && systemErrorCode(error) === "ENOENT") return;
		throw error;
	});
	if (!entry) return;
	if ((!entry.isDirectory() && !entry.isFile()) || (await realpath(source)) !== source) {
		throw new Error(`Remove links and special files before backing up: ${path}`);
	}
	yield { source, path };
	if (entry.isDirectory()) {
		for (const name of await readdir(source)) {
			if (
				name === "node_modules" &&
				(path === "workspaces" || path.startsWith("workspaces/")) &&
				(await lstat(join(source, name))).isDirectory()
			)
				continue;
			yield* entries(root, `${path}/${name}`);
		}
	}
	const after = await lstat(source, { bigint: true });
	if (entry.ino !== after.ino || entry.dev !== after.dev || entry.ctimeNs !== after.ctimeNs)
		throw new Error(changedFile);
}

export type SnapshotDetails = Pick<RecoveryStatus, "projectFolders" | "work">;
export async function* recoverySnapshot(db: TomeDb, details: SnapshotDetails, directory: string) {
	const temp = await mkdtemp(join(db.backupsDir, ".snapshot-"));
	try {
		const source = join(temp, "tome.sqlite");
		await backupNodeSqliteDatabase(db.sqlite, source, { verifyIntegrity: true });
		const snapshot = inspectSnapshot(source, db.dataDir);
		Object.assign(details, snapshot);
		if (snapshot.projectFolders.some((path) => isPathInside(directory, path) || isPathInside(path, directory)))
			throw new Error("Choose a backup folder outside your projects.");
		yield { path: "tome.sqlite", source };
		const links = worktreeLinks(db.dataDir, db.dataDir);
		for (const path of portableEntries) {
			for await (const entry of entries(db.dataDir, path, true)) {
				if (
					(entry.path.endsWith("/.git") || entry.path.endsWith("/gitdir")) &&
					(await lstat(entry.source)).isFile()
				)
					links.collect(entry.source);
				yield entry;
			}
		}
		links.verify();
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
}

async function save(db: TomeDb, location: string, writer: string, initialize = false) {
	if (!isAbsolute(location)) throw new Error("Choose an existing folder with an absolute path.");
	const root = await realpath(location);
	if (!initialize && root !== location) throw new Error("The backup folder has moved.");
	const directory = join(root, replicaFolder);
	if (isPathInside(root, db.dataDir) || isPathInside(db.dataDir, directory) || !(await lstat(root)).isDirectory())
		throw new Error("Choose a separate folder outside the host data directory.");
	if (initialize)
		await mkdir(directory, { mode: 0o700 }).catch((error) => {
			if (systemErrorCode(error) !== "EEXIST") throw error;
		});
	const destination = { directory, key: readWorkspaceKey(db.dataDir), writer };
	const head = await readReplica(destination);
	if (!initialize && !head) throw new Error("Reconnect the original backup drive before saving.");
	const details: SnapshotDetails = {};
	const { revision, createdAt, bytesSent } = await writeReplica({
		...destination,
		origin: db.dataDir,
		after: head?.revision ?? 0,
		files: recoverySnapshot(db, details, directory),
	});
	await pruneReplicas({ ...destination, keep: 48 });
	return { directory: root, revision, createdAt, bytesSent, ...details };
}

export async function continuousBackups(db: TomeDb, intervalMs = 5 * 60 * 1000) {
	const file = join(db.dataDir, "recovery.json");
	let preference: Preferences;
	let status: RecoveryStatus = { enabled: false, running: false };
	try {
		preference = await load(file);
	} catch {
		preference = { writer: randomUUID(), directory: null };
		status.error = "Review recovery.json on the host. Automatic backups could not start.";
	}
	let pending: { kind: RecoveryAction["action"]; result: Promise<RecoveryStatus> } | undefined;
	let closed = false;
	const apply = async (action: RecoveryAction) => {
		const { writer, directory } = preference;
		if (action.action === "disable") {
			await persistBackupOptions(file, { writer, directory: null });
			preference.directory = null;
			status = { enabled: false, running: false };
			return;
		}
		if (action.action === "enable" && directory)
			throw new Error("Turn off automatic backups before changing the folder.");
		const target = action.action === "enable" ? action.directory : directory;
		if (!target) throw new Error("Set up automatic backups first.");
		if (action.action === "verify") {
			if (action.revision !== status.revision)
				throw new Error("The saved revision changed. Check the latest backup.");
			const current = { ...status };
			delete current.verifiedAt;
			status = { ...current, running: true, checking: true };
			try {
				if ((await realpath(target)) !== target) throw new Error("The backup folder has moved.");
				const checked = await verifyReplica({
					directory: join(target, replicaFolder),
					key: readWorkspaceKey(db.dataDir),
					revision: action.revision,
				});
				if (checked.writer !== writer || checked.origin !== db.dataDir)
					throw new Error("Unexpected backup source.");
				if (current.error) current.error = "The last save failed. Choose Back up now to save recent changes.";
				status = { ...current, verifiedAt: Date.now() };
			} catch (error) {
				status = current;
				throw new Error("Couldn’t verify this revision. Check the backup drive and the original master.key.", {
					cause: error,
				});
			}
			return;
		}
		status = { ...status, running: true };
		try {
			// A crash between publishing the first revision and saving its location must leave the writer reusable.
			if (action.action === "enable") await persistBackupOptions(file, preference);
			const info = await save(db, target, writer, action.action === "enable");
			if (action.action === "enable") {
				await persistBackupOptions(file, { writer, directory: info.directory });
				preference.directory = info.directory;
			}
			const verifiedAt = status.revision === info.revision ? status.verifiedAt : undefined;
			status = { enabled: true, running: false, ...info, ...(verifiedAt && { verifiedAt }) };
		} catch (error) {
			let message = error instanceof Error ? error.message : "Backup failed.";
			if (systemErrorCode(error) === "ENOENT") {
				const missing = error instanceof Error && "path" in error ? error.path : undefined;
				message =
					typeof missing === "string" && isPathInside(missing, db.dataDir)
						? changedFile
						: "Reconnect the backup drive and try again.";
			}
			status = { ...status, running: false, error: message };
			delete status.verifiedAt;
			throw new Error(message, { cause: error });
		}
	};
	const run = (action: RecoveryAction): Promise<RecoveryStatus> => {
		if (closed) return Promise.reject(new Error("The host is shutting down."));
		const previous = pending;
		if (action.action === "save" && previous?.kind === "save") return previous.result;
		const start = async () => {
			// A failed drive check must not prevent the next request from turning backups off.
			if (previous) await previous.result.catch(() => undefined);
			await apply(action);
			return status;
		};
		const result = start().finally(() => {
			if (pending?.result === result) pending = undefined;
		});
		pending = { kind: action.action, result };
		return result;
	};
	const tick = () => {
		if (!closed && preference.directory && !pending)
			void run({ action: "save" }).catch(() => process.emitWarning("Automatic backup failed. Check Data & Backup."));
	};
	if (preference.directory) {
		status = { enabled: true, directory: preference.directory, running: false };
		tick();
	}
	const timer = setInterval(tick, intervalMs);
	timer.unref();
	return {
		status: () => status,
		change: run,
		async close() {
			closed = true;
			clearInterval(timer);
			await pending?.result.catch(() => undefined);
		},
	};
}
