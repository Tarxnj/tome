import {
	accessSync,
	constants,
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { worktreeLinks } from "./restore-worktrees.js";
import { acquireServerLock } from "../../../src/host-lock.js";

function inside(root: string, path: string) {
	const suffix = relative(root, path);
	return !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(`..${sep}`);
}

function copyEntry(from: string, to: string, collect: (path: string) => void) {
	cpSync(from, to, {
		recursive: true,
		filter(path) {
			const info = lstatSync(path);
			if (!info.isDirectory() && !info.isFile())
				throw new Error(`Remove links and special files before copying: ${path}`);
			if (info.isFile()) collect(join(to, relative(from, path)));
			return true;
		},
	});
}

function relocate(db: DatabaseSync, previous: string, target: string) {
	db.exec("PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");
	for (const [table, column, folder, key] of [
		["settings", "default_workspace_dir", "workspaces", "id"],
		["agents", "workspace_dir", "workspaces", "id"],
		["attachments", "disk_path", "attachments", "id"],
		["checkouts", "folder", "workspaces", "channel"],
	] as const) {
		if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(`tome_app_${table}`)) continue;
		const set = db.prepare(`UPDATE tome_app_${table} SET ${column}=? WHERE ${key}=?`);
		for (const row of db.prepare(`SELECT ${key} AS id, ${column} AS path FROM tome_app_${table}`).iterate()) {
			const path = String(row.path);
			if (table === "checkouts" && path === "") continue;
			if (!isAbsolute(path) || !inside(join(previous, folder), path))
				throw new Error(`Move external files and projects into the workspace before copying: ${path}`);
			const next = join(target, relative(previous, path));
			if (!existsSync(next)) throw new Error(`Missing workspace file or project: ${path}`);
			if (table === "checkouts" && !lstatSync(join(next, ".git"), { throwIfNoEntry: false })?.isFile())
				throw new Error(`Missing Git metadata for assigned worktree: ${path}`);
			if (row.id == null) throw new Error(`Missing key in ${table} workspace backup.`);
			set.run(next, row.id);
		}
	}
	if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tome_app_verification'").get())
		db.exec("DELETE FROM tome_app_verification");
	db.exec(`DELETE FROM tome_app_devices;
		DELETE FROM tome_app_pairing;
		DELETE FROM tome_app_push_keys;
		DELETE FROM tome_app_members;
		COMMIT;`);
	if (
		db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
		db.prepare("PRAGMA foreign_key_check").get()
	)
		throw new Error("The workspace copy failed database verification.");
}

function lockSource(root: string) {
	try {
		accessSync(root, constants.W_OK);
	} catch (error) {
		if (!(error instanceof Error && "code" in error && (error.code === "EROFS" || error.code === "EACCES")))
			throw error;
		const marker = lstatSync(join(root, ".tome-copy-root"), { throwIfNoEntry: false });
		const live = ["owner.sqlite", "server.lock", "tome.sqlite-wal", "tome.sqlite-shm", "tome.sqlite-journal"];
		if (!marker?.isFile() || live.some((name) => lstatSync(join(root, name), { throwIfNoEntry: false })))
			throw new Error("A read-only source must be an unopened offline workspace copy.");
		return;
	}
	return acquireServerLock(root, 0);
}

export function copyWorkspace(source: string, destination: string) {
	const root = realpathSync.native(source);
	const target = join(realpathSync.native(dirname(resolve(destination))), basename(resolve(destination)));
	if (inside(root, target)) throw new Error("Choose a new directory outside the workspace.");
	const database = join(root, "tome.sqlite");
	const key = join(root, "master.key");
	if (
		!lstatSync(database).isFile() ||
		!lstatSync(key).isFile() ||
		Buffer.from(readFileSync(key, "utf8"), "base64").length !== 32
	)
		throw new Error("Choose a workspace with its original database and master key.");
	const lock = lockSource(root);
	try {
		mkdirSync(target, { mode: 0o700 });
		try {
			const marker = join(root, ".tome-copy-root");
			if (lstatSync(marker, { throwIfNoEntry: false })?.isSymbolicLink())
				throw new Error("Invalid workspace marker.");
			const previous = existsSync(marker) ? readFileSync(marker, "utf8") : root;
			if (!isAbsolute(previous)) throw new Error("Invalid workspace marker.");
			const links = worktreeLinks(previous, target);
			for (const entry of [
				"master.key",
				"workspaces",
				"attachments",
				"isolated-workspaces",
				"appearance.css",
				"extensions",
				"modules",
			]) {
				const path = join(root, entry);
				if (lstatSync(path, { throwIfNoEntry: false })) copyEntry(path, join(target, entry), links.collect);
			}
			links.restore();
			const snapshot = join(target, "tome.sqlite");
			const original = new DatabaseSync(database, { readOnly: true });
			try {
				original.prepare("VACUUM INTO ?").run(snapshot);
			} finally {
				original.close();
			}
			const db = new DatabaseSync(snapshot);
			try {
				relocate(db, previous, target);
			} finally {
				db.close();
			}
			writeFileSync(join(target, ".tome-copy-root"), target, { mode: 0o600 });
		} catch (error) {
			rmSync(target, { recursive: true, force: true });
			throw error;
		}
	} finally {
		lock?.release();
	}
}
