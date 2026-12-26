import { readMasterKey, readWorkspaceKey } from "../../../src/storage/workspace-key.js";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { listReplicaRevisions, restoreReplica } from "@tome/spine/backup/node";
import { HttpError } from "@tome/spine/http";
import type { RestoreRequest, RestoreReview } from "@tome/shared";
import { isPathInside, resolveCanonicalPath } from "../../../src/security.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { systemErrorCode } from "../../../src/system-error.js";
import { isWorkspaceDatabase, replicaFolder, restoreWorkspace } from "./restore.js";
import { verifyPortablePaths } from "./workspace-copy.js";

async function folder(path: string) {
	if (!isAbsolute(path)) throw new Error("Choose an existing folder with an absolute path.");
	return realpath(path);
}

async function prepare(db: TomeDb, request: RestoreRequest, signal: AbortSignal) {
	const root = await folder(request.directory);
	const directory = join(root, replicaFolder);
	if (request.action === "list") {
		const revisions = await listReplicaRevisions(directory);
		if (!revisions.length)
			throw new Error("No saved revisions in this folder. Choose the folder containing tome-recovery.");
		return { revisions };
	}
	const keyFile = join(await folder(request.keyDirectory), "master.key");
	if (isPathInside(keyFile, root)) throw new Error("Use the original key from a separate private folder.");
	const key = readMasterKey(keyFile);
	if (key.equals(readWorkspaceKey(db.dataDir)))
		throw new Error("This backup belongs to the running host. Stop it and use a new host for recovery.");
	if (request.action === "review") {
		const original = await mkdtemp(join(db.backupsDir, ".review-"));
		try {
			const target = join(original, "data");
			const item = await restoreReplica({
				directory,
				key,
				revision: request.revision,
				target,
				signal,
				filter: isWorkspaceDatabase,
			});
			const projectFolders = verifyPortablePaths(join(target, "tome.sqlite"), item.origin, "inspect");
			return { createdAt: item.createdAt, projectFolders, receipt: item.manifestId } satisfies RestoreReview;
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
	await restoreWorkspace({
		folder: root,
		keyFile,
		destination,
		revision: request.revision,
		projects: request.projects,
		review: { receipt: request.receipt, protectedPaths, signal },
	});
	return { directory: destination };
}

export function desktopRestore(db: TomeDb) {
	let pending: { stop: AbortController; result: Promise<unknown> } | undefined;
	return {
		async run(request: RestoreRequest, signal: AbortSignal) {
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
