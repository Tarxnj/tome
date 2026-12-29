import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { readMasterKey, keyFingerprint } from "../../../src/storage/workspace-key.js";
import { lstat, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { restoreReplica, verifyReplica } from "@tome/kit/backup/node";
import { isRecord, parseJson } from "@tome/kit/json";
import { isPathInside } from "../../../src/security.js";
import { readStableFile } from "@tome/kit/files";
import { installRecoveredWorkspace, portableEntries, sourceFingerprint } from "./workspace-copy.js";

export const replicaFolder = "tome-recovery";

async function projectMap(paths: unknown, blocked: string[]) {
	if (!isRecord(paths)) throw new Error("Provide a JSON object of old and new project folders.");
	const result = new Map<string, string>();
	for (const [old, dir] of Object.entries(paths)) {
		if (!isAbsolute(old) || typeof dir !== "string" || !isAbsolute(dir))
			throw new Error("Use absolute project paths.");
		const replacement = await realpath(dir);
		if (
			!(await lstat(replacement)).isDirectory() ||
			blocked.some((path) => isPathInside(replacement, path) || isPathInside(path, replacement)) ||
			[...result.values()].includes(replacement)
		)
			throw new Error("Choose separate project folders outside the host, backup and key locations.");
		result.set(old, replacement);
	}
	return result;
}

export function isWorkspaceDatabase(path: string, folder: boolean) {
	if (path === "tome.sqlite" && !folder) return true;
	if (!portableEntries.some((entry) => path === entry || path.startsWith(`${entry}/`)))
		throw new Error("Unexpected file in the workspace backup.");
	return false;
}

type RestoreOptions = {
	folder: string;
	destination: string;
	projects: unknown;
	revision?: number;
	review?: { receipt: string; protectedPaths: string[]; signal: AbortSignal; runningFingerprint: string };
};

async function restoreWorkspace(options: RestoreOptions & { keyFile: string }) {
	const key = readMasterKey(options.keyFile);
	return installRevision({ ...options, key, credentials: { key, file: options.keyFile } });
}

type Keys = { key: Buffer; file: string } | null;
function credentialKey(source: string, credentials: Keys, runningFingerprint?: string) {
	const saved = new DatabaseSync(source);
	try {
		const expected = sourceFingerprint(saved, runningFingerprint);
		if (credentials) {
			if (expected !== keyFingerprint(credentials.key))
				throw new Error("The original master.key does not match the saved workspace.");
			return credentials.key;
		}
		const fresh = randomBytes(32);
		saved.exec(`PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;
			DELETE FROM tome_app_credentials;
			UPDATE tome_app_custom_providers SET api_key_enc=NULL;
			UPDATE tome_app_mcp_servers SET env_enc=NULL,enabled=0;
			UPDATE tome_app_a2a_peers SET auth_token_enc=NULL,enabled=0,status='disconnected',last_error=NULL;`);
		if (saved.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tome_app_discord_bots'").get())
			saved.exec("DELETE FROM tome_app_discord_bots");
		saved.prepare("INSERT OR REPLACE INTO tome_app_key_identity VALUES(1,?)").run(keyFingerprint(fresh));
		saved.exec("COMMIT");
		return fresh;
	} finally {
		saved.close();
	}
}

export async function installRevision(options: RestoreOptions & { key: Buffer; credentials: Keys }) {
	const { folder, key, destination, revision, review, credentials } = options;
	const directory = await realpath(folder);
	const parent = await realpath(dirname(resolve(destination)));
	const target = join(parent, basename(resolve(destination)));
	if (isPathInside(target, directory)) throw new Error("Choose a new directory outside the backup folder.");
	if (review?.protectedPaths.some((path) => isPathInside(target, path)))
		throw new Error("Choose a folder outside this host and its projects.");
	const staging = await mkdtemp(join(parent, ".tome-restore-"));
	try {
		const incoming = join(staging, "data");
		const gitFiles: string[] = [];
		const restored = await restoreReplica({
			key,
			directory: join(directory, replicaFolder),
			target: incoming,
			...(revision !== undefined && { revision }),
			...(review && { signal: review.signal, expectedManifest: review.receipt }),
			filter(path, folder) {
				if (isWorkspaceDatabase(path, folder)) return true;
				if (!folder && (path.endsWith("/.git") || path.endsWith("/gitdir"))) gitFiles.push(path);
				return true;
			},
		});
		const projects = await projectMap(options.projects, [
			directory,
			restored.origin,
			staging,
			target,
			...(credentials ? [await realpath(credentials.file)] : []),
			...(review?.protectedPaths ?? []),
		]);
		const master = credentialKey(join(incoming, "tome.sqlite"), credentials, review?.runningFingerprint);
		await writeFile(join(incoming, "master.key"), `${master.toString("base64")}\n`, {
			mode: 0o600,
			flag: "wx",
			flush: true,
		});
		review?.signal.throwIfAborted();
		installRecoveredWorkspace(incoming, restored.origin, target, gitFiles, projects);
		return { action: "restored", revision: restored.revision };
	} finally {
		await rm(staging, { recursive: true, force: true });
	}
}

export async function recoverWorkspace(argv: string[]) {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			"key-file": { type: "string" },
			check: { type: "boolean" },
			"source-stopped": { type: "boolean" },
			revision: { type: "string" },
			projects: { type: "string" },
		},
	});
	const [folder, destination] = positionals;
	const revision = values.revision === undefined ? undefined : Number(values.revision);
	if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1))
		throw new Error("Choose a positive revision number.");
	if (values.check) {
		if (
			!folder ||
			positionals.length !== 1 ||
			!values["key-file"] ||
			values["source-stopped"] ||
			values.projects !== undefined
		)
			throw new Error("Use tome recover <backup-folder> --check --key-file <original-master.key> [--revision <n>].");
		const checked = await verifyReplica({
			key: readMasterKey(values["key-file"]),
			directory: join(await realpath(folder), replicaFolder),
			...(revision !== undefined && { revision }),
		});
		return { action: "verified", revision: checked.revision };
	}
	if (!values["source-stopped"])
		throw new Error("Stop the original host before recovery, then pass --source-stopped.");
	if (!folder || !destination || positionals.length !== 2 || !values["key-file"])
		throw new Error(
			"Use tome recover <backup-folder> <new-directory> --key-file <original-master.key> --source-stopped [--revision <n>] [--projects <folders.json>].",
		);
	const projects =
		values.projects === undefined ? {} : parseJson((await readStableFile(resolve(values.projects), 1)).toString());
	return restoreWorkspace({
		folder,
		destination,
		keyFile: values["key-file"],
		projects,
		...(revision !== undefined && { revision }),
	});
}
