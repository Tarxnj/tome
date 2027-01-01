import type { SnapshotWork } from "@tome/shared";
import { keyFingerprint, readWorkspaceKey, writeKeyFile } from "../../../src/storage/workspace-key.js";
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
import { APPROVAL_SIGNAL } from "../../approvals/server/approval-gate.js";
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
	mode: { paths: ReadonlyMap<string, boolean> } | "verify" | "relocate",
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
			const index = typeof mode === "object" ? mode.paths : undefined;
			const name = index ? relative(previous, path).split(sep).join("/") : "";
			if (index ? index.get(name) !== (table !== "attachments") : !existsSync(next))
				throw new Error(`Missing workspace file or project: ${path}`);
			if (table === "checkouts") {
				const git = index
					? index.get(`${name}/.git`) === false
					: lstatSync(join(next, ".git"), { throwIfNoEntry: false })?.isFile();
				if (!git) throw new Error(`Missing Git metadata for assigned worktree: ${path}`);
			}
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
export function verifySourceKey(db: DatabaseSync, runningFingerprint?: string, originalKey?: Buffer) {
	const fingerprint = db.prepare("SELECT fingerprint FROM tome_app_key_identity WHERE id=1").get()?.fingerprint;
	if (typeof fingerprint !== "string") throw new Error("Missing workspace key identity in the backup.");
	if (fingerprint === runningFingerprint)
		throw new Error("This backup belongs to the running host. Stop it and use a new host for recovery.");
	if (originalKey && fingerprint !== keyFingerprint(originalKey))
		throw new Error("The original master.key does not match the saved workspace.");
}

// Read the saved scheduler state in place. Opening the runtime would migrate the copy and claim work.
function snapshotWork(db: DatabaseSync): SnapshotWork {
	const missing = db
		.prepare(`WITH required(name) AS (VALUES
		('tome_engine_runs'),('tome_engine_journal'),('tome_engine_signals'),('tome_engine_signal_waits'),
		('tome_engine_waiters'),('tome_engine_step_attempts'),('tome_conversations'),('tome_entries'),
		('tome_submissions'),('tome_app_channels'),('tome_app_approvals'))
		SELECT name FROM required EXCEPT SELECT name FROM sqlite_schema WHERE type='table'
		UNION ALL SELECT 'call_key' WHERE NOT EXISTS (
			SELECT 1 FROM pragma_table_info('tome_app_approvals') WHERE name='call_key'
		) LIMIT 1`)
		.get();
	if (missing) return { kind: "unknown" };
	const summary = db
		.prepare(`WITH active AS (
		SELECT run_id FROM tome_engine_runs WHERE status IN ('queued','running','suspended','completing')
	), chats AS (
		SELECT id, CASE WHEN json_valid(active_run_json) THEN json_extract(active_run_json,'$.runId') END AS run_id
		FROM tome_conversations WHERE active_run_json IS NOT NULL
	)
	SELECT (SELECT count(*) FROM active) AS unfinishedRuns, count(*) AS pendingApprovals,
		count(r.run_id) AS linked,
		EXISTS(SELECT 1 FROM chats t WHERE NOT EXISTS (SELECT 1 FROM active WHERE run_id=t.run_id))
		OR EXISTS(SELECT 1 FROM tome_engine_signal_waits w JOIN active r ON r.run_id=w.run_id
			WHERE w.signal=? AND NOT EXISTS (
				SELECT 1 FROM tome_app_approvals a WHERE a.run_id=w.run_id AND a.call_key=w.key
			)) AS missing
	FROM tome_app_approvals a
	LEFT JOIN tome_app_channels c ON c.id=a.channel_id
	LEFT JOIN chats t ON t.id=c.runtime_conversation_id
	LEFT JOIN active r ON r.run_id=a.run_id AND t.run_id=r.run_id
		AND EXISTS(SELECT 1 FROM tome_engine_journal j WHERE j.run_id=a.run_id)
	WHERE a.status='pending'`)
		.get(APPROVAL_SIGNAL);
	if (!summary || summary.missing || summary.linked !== summary.pendingApprovals) return { kind: "unknown" };
	return {
		kind: "execution",
		unfinishedRuns: Number(summary.unfinishedRuns),
		pendingApprovals: Number(summary.pendingApprovals),
	};
}

export function inspectSnapshot(
	snapshot: string,
	root: string,
	review?: { runningFingerprint: string; originalKey?: Buffer; paths: ReadonlyMap<string, boolean> },
) {
	const db = new DatabaseSync(snapshot, { readOnly: true });
	try {
		if (review) verifySourceKey(db, review.runningFingerprint, review.originalKey);
		const projectFolders = workspacePaths(db, root, root, review ?? "verify", new Map());
		const work = snapshotWork(db);
		if (review && work.kind === "execution" && work.pendingApprovals > 0) {
			const tools = db
				.prepare(`SELECT tool_name FROM tome_app_approvals
				WHERE status='pending' ORDER BY created_at DESC LIMIT 3`)
				.all();
			work.pendingTools = tools.flatMap(({ tool_name }) =>
				typeof tool_name === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(tool_name) ? [tool_name] : [],
			);
		}
		return { projectFolders, work };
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
		"tome_app_session_guides",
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
