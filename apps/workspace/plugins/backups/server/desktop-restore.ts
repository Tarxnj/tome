import { keyFingerprint, readMasterKey, readWorkspaceKey } from "../../../src/storage/workspace-key.js";
import { mkdtemp, realpath, rm, mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
	listReplicaRevisions,
	restoreReplica,
	listRemoteReplicaRevisions,
	remoteReplicaKey,
	downloadRemoteReplica,
} from "@tome/kit/backup/node";
import { HttpError } from "@tome/kit/http";
import type { RestoreRequest, RestoreReview, RemoteRestoreRequest } from "@tome/shared";
import { isPathInside, resolveCanonicalPath } from "../../../src/security.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { systemErrorCode } from "../../../src/system-error.js";
import { useBackupStore } from "./remote-destination.js";
import { isWorkspaceDatabase, replicaFolder, installRevision } from "./restore.js";
import { inspectSnapshot } from "./workspace-copy.js";

async function folder(path: string) {
	if (!isAbsolute(path)) throw new Error("Choose an existing folder with an absolute path.");
	return realpath(path);
}

type Selection =
	| (Exclude<RestoreRequest, { action: "list" }> & { keyFile: string })
	| Exclude<RemoteRestoreRequest, { action: "list" }>;
function history(revisions: number[]) {
	if (!revisions.length)
		throw new Error("No saved revisions in this folder. Choose the folder containing tome-recovery.");
	return { revisions };
}
async function prepare(db: TomeDb, request: RestoreRequest | RemoteRestoreRequest, signal: AbortSignal) {
	if ("connection" in request) {
		return useBackupStore(db, request.connection, signal, false, async (store) => {
			if (request.action === "list") return history(await listRemoteReplicaRevisions(store, signal));
			const key = await remoteReplicaKey(store, request.passphrase, { signal });
			const root = await mkdtemp(join(db.backupsDir, ".download-"));
			try {
				const directory = join(root, replicaFolder);
				await mkdir(directory, { mode: 0o700 });
				await downloadRemoteReplica({ store, directory, key, revision: request.revision, signal });
				return await recover(db, request, signal, root, key);
			} finally {
				await rm(root, { recursive: true, force: true });
			}
		});
	}
	const root = await folder(request.directory);
	if (request.action === "list") return history(await listReplicaRevisions(join(root, replicaFolder)));
	const keyFile = await credentialFile(request.keyDirectory, root);
	return recover(db, { ...request, keyFile }, signal, root, readMasterKey(keyFile));
}

async function credentialFile(path: string, root: string) {
	const keyFile = join(await folder(path), "master.key");
	if (isPathInside(keyFile, root)) throw new Error("Use the original key from a separate private folder.");
	return keyFile;
}

async function recover(db: TomeDb, request: Selection, signal: AbortSignal, root: string, key: Buffer) {
	const directory = join(root, replicaFolder);
	const runningFingerprint = keyFingerprint(readWorkspaceKey(db.dataDir));
	if (request.action === "review") {
		const original = await mkdtemp(join(db.backupsDir, ".review-"));
		try {
			const target = join(original, "data");
			const paths = new Map<string, boolean>();
			const item = await restoreReplica({
				directory,
				key,
				revision: request.revision,
				target,
				signal,
				filter(path, folder) {
					if (isWorkspaceDatabase(path, folder)) return true;
					paths.set(path, folder);
					// Restore also creates any parent directories omitted from the file list.
					for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) {
						const parent = path.slice(0, i);
						if (paths.has(parent)) break;
						paths.set(parent, true);
					}
					return false;
				},
			});
			const snapshot = inspectSnapshot(join(target, "tome.sqlite"), item.origin, {
				runningFingerprint,
				paths,
				...("directory" in request && { originalKey: key }),
			});
			return { createdAt: item.createdAt, ...snapshot, receipt: item.manifestId } satisfies RestoreReview;
		} finally {
			await rm(original, { recursive: true, force: true });
		}
	}
	const destination = join(await folder(request.parent), `tome-restored-${request.revision}`);
	const paths = [
		db.dataDir,
		(await db.getSettings()).defaultWorkspaceDir,
		...(await db.listAgents(true)).map((agent) => agent.workspaceDir),
	];
	const protectedPaths = Array.from(new Set(paths), (path) => resolveCanonicalPath(path));
	let credentials = null;
	if ("credentials" in request) {
		if (request.credentials.mode === "original") {
			const file = await credentialFile(request.credentials.keyDirectory, root);
			credentials = { file, key: readMasterKey(file), reset: false };
		}
	} else {
		credentials = { file: request.keyFile, key, reset: !!request.resetSignIns };
	}
	await installRevision({
		folder: root,
		key,
		credentials,
		destination,
		revision: request.revision,
		projects: request.projects,
		review: { receipt: request.receipt, protectedPaths, signal, runningFingerprint },
	});
	return { directory: destination };
}

export function desktopRestore(db: TomeDb) {
	let pending: { stop: AbortController; result: Promise<unknown> } | undefined;
	return {
		async run(request: RestoreRequest | RemoteRestoreRequest, signal: AbortSignal) {
			if (pending) throw new HttpError(409, "Another recovery is already in progress.");
			const stop = new AbortController();
			const result = prepare(db, request, AbortSignal.any([stop.signal, signal]));
			pending = { stop, result };
			try {
				return await result;
			} catch (error) {
				const code = systemErrorCode(error);
				if (code === "EEXIST")
					throw new HttpError(400, "That destination already exists. Choose another parent folder.");
				if (code === "ENOENT" || code === "ENOTDIR")
					throw new HttpError(
						400,
						"Check the backup, original master.key and selected folders. A file or folder is missing.",
					);
				throw new HttpError(400, error instanceof Error ? error.message : "Could not recover this workspace.");
			} finally {
				pending = undefined;
			}
		},
		async close() {
			pending?.stop.abort();
			await pending?.result.catch(() => undefined);
		},
	};
}
