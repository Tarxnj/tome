import { readWorkspaceKey, writeKeyFile } from "../../../src/storage/workspace-key.js";
import {
	accessSync,
	constants,
	cpSync,
	renameSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { isRecord, parseJson } from "@tome/kit/json";
import { recoveredApprovalsSchema } from "../../approvals/server/approval-store.js";
import { fileApprovalField } from "../../approvals/server/policy.js";
import { recoveryMarker, sha256Hex } from "../../../src/security.js";
import { DatabaseSync } from "node:sqlite";
import { worktreeLinks } from "./restore-worktrees.js";
import { acquireServerLock } from "../../../src/host-lock.js";

export const portableEntries = [
	"workspaces",
	"attachments",
	"isolated-workspaces",
	"appearance.css",
	"extensions",
	"modules",
] as const;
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

// Regular offline copies stay self-contained. A recovery snapshot can retain external
// folder names only when the new owner reconnects them explicitly during restore.
function workspacePaths(
	db: DatabaseSync,
	previous: string,
	target: string,
	mode: "inspect" | "verify" | "relocate",
	external?: ReadonlyMap<string, string>,
) {
	const requested = new Set<string>();
	for (const [table, column, folder, key] of [
		["settings", "default_workspace_dir", "workspaces", "id"],
		["agents", "workspace_dir", "workspaces", "id"],
		["attachments", "disk_path", "attachments", "id"],
		["checkouts", "folder", "workspaces", "channel"],
	] as const) {
		if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(`tome_app_${table}`)) continue;
		const set =
			mode === "relocate" ? db.prepare(`UPDATE tome_app_${table} SET ${column}=? WHERE ${key}=?`) : undefined;
		for (const row of db.prepare(`SELECT ${key} AS id, ${column} AS path FROM tome_app_${table}`).iterate()) {
			const path = String(row.path);
			if (table === "checkouts" && path === "") continue;
			let next = join(target, relative(previous, path));
			if (!isAbsolute(path) || !inside(join(previous, folder), path)) {
				if (
					!external ||
					!isAbsolute(path) ||
					(table !== "settings" && table !== "agents") ||
					inside(previous, path) ||
					inside(path, previous)
				)
					throw new Error(`Move external files and projects into the workspace before copying: ${path}`);
				requested.add(path);
				const replacement = external.get(path);
				if (!replacement) continue;
				next = replacement;
			}
			if (mode === "inspect") continue;
			if (!existsSync(next)) throw new Error(`Missing workspace file or project: ${path}`);
			if (table === "checkouts" && !lstatSync(join(next, ".git"), { throwIfNoEntry: false })?.isFile())
				throw new Error(`Missing Git metadata for assigned worktree: ${path}`);
			if (row.id == null) throw new Error(`Missing key in ${table} workspace backup.`);
			set?.run(next, row.id);
		}
	}
	if (mode === "relocate" && external) {
		const missing = [...requested].filter((path) => !external.has(path));
		if (missing.length)
			throw new Error(
				`Reconnect external projects with --projects <folders.json>. Supply a replacement for ${JSON.stringify(missing)}.`,
			);
		if (requested.size !== external.size) throw new Error("Remove unknown projects from the folder map.");
	}
	return [...requested].sort();
}
export function sourceFingerprint(db: DatabaseSync, runningFingerprint?: string) {
	const fingerprint = db.prepare("SELECT fingerprint FROM tome_app_key_identity WHERE id=1").get()?.fingerprint;
	if (typeof fingerprint !== "string") throw new Error("Missing workspace key identity in the backup.");
	if (fingerprint === runningFingerprint)
		throw new Error("This backup belongs to the running host. Stop it and use a new host for recovery.");
	return fingerprint;
}

export function verifyPortablePaths(snapshot: string, root: string, review?: { runningFingerprint: string }) {
	const db = new DatabaseSync(snapshot, { readOnly: true });
	try {
		if (review) sourceFingerprint(db, review.runningFingerprint);
		return workspacePaths(db, root, root, review ? "inspect" : "verify", new Map());
	} finally {
		db.close();
	}
}
/** Reissue pending local file requests only. A past approval never authorizes a relocated target. */
function relocatePendingFiles(
	db: DatabaseSync,
	previous: string,
	target: string,
	projects?: ReadonlyMap<string, string>,
) {
	const roots: [string, string][] = [[join(previous, "workspaces"), join(target, "workspaces")], ...(projects ?? [])];
	roots.sort(([a], [b]) => b.length - a.length);
	db.exec(recoveredApprovalsSchema);
	const remember = db.prepare(
		"INSERT INTO tome_app_recovered_approvals(approval_id,original_hash) VALUES(?,?) ON CONFLICT(approval_id) DO NOTHING",
	);
	const update = db.prepare(
		"UPDATE tome_app_approvals SET id=?,args_json=?,args_hash=? WHERE id=? AND status='pending'",
	);
	const pending = db
		.prepare("SELECT id,tool_name,args_json,args_hash FROM tome_app_approvals WHERE status='pending'")
		.all();
	for (const row of pending) {
		const encoded = String(row.args_json);
		if (typeof row.id !== "string" || sha256Hex(encoded) !== row.args_hash) continue;
		const args = parseJson(encoded);
		if (!isRecord(args)) continue;
		const field = fileApprovalField(String(row.tool_name), args);
		const path = field && args[field];
		if (!field || typeof path !== "string" || !isAbsolute(path)) continue;
		const root = roots.find(([from]) => inside(from, path));
		if (!root) continue;
		const changed = JSON.stringify({ ...args, [field]: join(root[1], relative(root[0], path)) });
		remember.run(row.id, row.args_hash);
		update.run(`apr-${randomUUID().slice(0, 10)}`, changed, sha256Hex(changed), row.id);
	}
}
function relocate(db: DatabaseSync, previous: string, target: string, projects?: ReadonlyMap<string, string>) {
	db.exec("PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");
	workspacePaths(db, previous, target, "relocate", projects);
	for (const table of [
		"tome_app_verification",
		"tome_app_machine_access",
		"tome_app_session_links",
		"tome_app_ssh_work",
		"tome_app_terminal_folders",
		"tome_app_sharing_group_members",
		"tome_app_sharing_groups",
		"tome_app_invitations",
		"tome_app_invitation_tokens",
		"tome_app_roles",
		"tome_app_sharing_audit",
		"tome_app_workspace_owners",
		"tome_app_owner_epoch",
	]) {
		if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
			db.exec(`DELETE FROM ${table}`);
	}
	if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tome_app_discord_bots'").get())
		db.exec("UPDATE tome_app_discord_bots SET paused=1");
	relocatePendingFiles(db, previous, target, projects);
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

function publishWorkspace(
	previous: string,
	target: string,
	populate: (collect: (path: string) => void) => void,
	projects?: ReadonlyMap<string, string>,
) {
	if (!isAbsolute(previous)) throw new Error("Invalid workspace marker.");
	mkdirSync(target, { mode: 0o700 });
	const marker = join(target, recoveryMarker);
	try {
		writeFileSync(marker, previous, { mode: 0o600, flag: "wx", flush: true });
		const links = worktreeLinks(previous, target);
		populate(links.collect);
		links.verify(true);
		const db = new DatabaseSync(join(target, "tome.sqlite"));
		try {
			relocate(db, previous, target, projects);
		} finally {
			db.close();
		}
		writeFileSync(join(target, ".tome-copy-root"), target, { mode: 0o600, flag: "wx", flush: true });
		rmSync(marker);
	} catch (error) {
		rmSync(target, { recursive: true, force: true });
		throw error;
	}
}

export function installRecoveredWorkspace(
	source: string,
	previous: string,
	target: string,
	gitFiles: string[],
	projects: ReadonlyMap<string, string>,
) {
	publishWorkspace(
		previous,
		target,
		(collect) => {
			// All verified files are already on the destination volume. Keep the database private until its files are in place.
			for (const entry of [...portableEntries, "master.key", "tome.sqlite"]) {
				const path = join(source, entry);
				if (entry === "master.key" || entry === "tome.sqlite" || existsSync(path))
					renameSync(path, join(target, entry));
			}
			for (const path of gitFiles) collect(join(target, path));
		},
		projects,
	);
}

export function copyWorkspace(source: string, destination: string) {
	const root = realpathSync.native(source);
	const target = join(realpathSync.native(dirname(resolve(destination))), basename(resolve(destination)));
	if (inside(root, target)) throw new Error("Choose a new directory outside the workspace.");
	const database = join(root, "tome.sqlite");
	let key: Buffer;
	try {
		if (!lstatSync(database).isFile()) throw new Error("Invalid database file.");
		key = readWorkspaceKey(root);
	} catch (cause) {
		throw new Error("Choose a workspace with its original database and master key.", { cause });
	}
	const lock = lockSource(root);
	try {
		const marker = join(root, ".tome-copy-root");
		const info = lstatSync(marker, { throwIfNoEntry: false });
		if (info && !info.isFile()) throw new Error("Invalid workspace marker.");
		const previous = info ? readFileSync(marker, "utf8") : root;
		publishWorkspace(previous, target, (collect) => {
			writeKeyFile(join(target, "master.key"), key);
			for (const entry of portableEntries) {
				const path = join(root, entry);
				if (lstatSync(path, { throwIfNoEntry: false })) copyEntry(path, join(target, entry), collect);
			}
			const original = new DatabaseSync(database, { readOnly: true });
			try {
				original.prepare("VACUUM INTO ?").run(join(target, "tome.sqlite"));
			} finally {
				original.close();
			}
		});
	} finally {
		lock?.release();
	}
}
