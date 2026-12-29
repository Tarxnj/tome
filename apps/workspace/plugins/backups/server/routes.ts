import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { remoteBackups } from "./remote-backups.js";
import { RemoteBackupActionSchema, RemoteRestoreRequestSchema } from "@tome/shared";
import { desktopRestore } from "./desktop-restore.js";
import { keyStorage, setKeyStorage } from "../../../src/storage/workspace-key.js";
import { KeyStorageSchema, RecoveryActionSchema, RestoreRequestSchema } from "@tome/shared";
import { continuousBackups } from "./continuous.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { isAbsolute, join, sep } from "node:path";
import { open, realpath, stat } from "node:fs/promises";
import type { TomeDb } from "../../../src/storage/database.js";
import { constants, existsSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Type } from "typebox";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "@tome/kit/http";
import {
	createVerifiedBackup,
	deleteBackupFile,
	exportTomeArchive,
	importTomeArchive,
	listBackups,
	resolveSafeBackupPath,
} from "./archive-service.js";
async function dailyBackup(db: TomeDb, destination: string) {
	if (!isAbsolute(destination)) throw new Error("Set TOME_BACKUP_DIR to an existing absolute directory.");
	const root = await realpath(destination);
	const local = await realpath(db.dataDir);
	if (root === local || root.startsWith(local + sep) || !(await stat(root)).isDirectory())
		throw new Error("Choose a separate backup folder outside the host data directory.");
	const file = join(root, `tome-${new Date().toISOString().slice(0, 10)}.sqlite`);
	if (!existsSync(file)) await createVerifiedBackup(db, file);
}

function scheduleBackups(db: TomeDb, destination = process.env.TOME_BACKUP_DIR) {
	if (!destination) return;
	let pending: Promise<void> | undefined;
	const run = () => {
		pending ??= dailyBackup(db, destination)
			.catch((error) => process.emitWarning(`Scheduled backup failed. Retrying in an hour. ${String(error)}`))
			.finally(() => {
				pending = undefined;
			});
	};
	run();
	const timer = setInterval(run, 3600000);
	timer.unref();
	return async () => {
		clearInterval(timer);
		await pending;
	};
}

export const backupsApp: AppExtension = {
	name: "backups",
	async start({ db, runtime }) {
		const recovery = await continuousBackups(db);
		const restore = desktopRestore(db);
		const remote = await remoteBackups(db);
		const close = scheduleBackups(db);
		return {
			async close() {
				await Promise.all([recovery.close(), remote.close(), restore.close(), close?.()]);
			},
			async handle(request) {
				const { req, res, url, method, device } = request;
				const path = url.pathname;
				if (path === "/api/backups/key-storage") {
					if (device) throw new HttpError(403, "Manage credential storage on the host.");
					if (method === "POST") {
						const { storage } = parseSchema(KeyStorageSchema, await readJsonBody(req));
						try {
							await setKeyStorage(db.dataDir, storage);
						} catch (error) {
							throw new HttpError(409, error instanceof Error ? error.message : "Could not change key storage.");
						}
					} else if (method !== "GET") throw new HttpError(405, "Use GET or POST.");
					sendJson(res, 200, { storage: keyStorage(db.dataDir) });
					return true;
				}
				if (path === "/api/backups/restore" || path === "/api/backups/restore/remote") {
					if (device) throw new HttpError(403, "Recover workspaces on the host.");
					if (method !== "POST") throw new HttpError(405, "Use POST.");
					const body = await readJsonBody(req);
					const action = path.endsWith("/remote")
						? parseSchema(RemoteRestoreRequestSchema, body)
						: parseSchema(RestoreRequestSchema, body);
					const stop = new AbortController();
					const cancel = () => stop.abort();
					res.once("close", cancel);
					try {
						const result = await restore.run(action, stop.signal);
						sendJson(res, action.action === "restore" ? 201 : 200, result);
					} finally {
						res.off("close", cancel);
					}
					return true;
				}
				if (path === "/api/backups/continuous" || path === "/api/backups/remote") {
					const offsite = path.endsWith("/remote");
					if (!canAdministerWorkspace(request)) throw new HttpError(403, "Manage backups on the host.");
					if (method === "GET") {
						sendJson(res, 200, offsite ? remote.status() : recovery.status());
						return true;
					}
					if (method !== "POST") throw new HttpError(405, "Use GET or POST.");
					const body = await readJsonBody(req);
					try {
						sendJson(
							res,
							200,
							offsite
								? await remote.change(parseSchema(RemoteBackupActionSchema, body))
								: await recovery.change(parseSchema(RecoveryActionSchema, body)),
						);
					} catch (error) {
						throw new HttpError(
							400,
							error instanceof Error ? error.message : "Could not update automatic backups.",
						);
					}
					return true;
				}
				if (method === "GET" && path === "/api/backups") {
					sendJson(res, 200, listBackups(db));
					return true;
				}

				if (method === "POST" && path === "/api/backup") {
					const backup = await createVerifiedBackup(db);
					sendJson(res, 201, {
						filename: backup.filename,
						bytes: backup.bytes,
						createdAt: backup.createdAt,
						integrityOk: backup.integrityOk,
					});
					return true;
				}

				const backupFileMatch = path.match(/^\/api\/backups\/([^/]+)$/);
				if (backupFileMatch) {
					const filename = safeDecodeParam(backupFileMatch[1]);
					if (method === "GET") {
						let filePath: string;
						try {
							filePath = resolveSafeBackupPath(db, filename);
						} catch (error) {
							throw new HttpError(400, error instanceof Error ? error.message : "Invalid backup filename.");
						}
						const file = await open(
							filePath,
							constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
						).catch((error: unknown) => {
							if (
								error instanceof Error &&
								"code" in error &&
								(error.code === "ENOENT" || error.code === "ELOOP")
							)
								throw new HttpError(404, "Backup not found.");
							throw error;
						});
						try {
							const st = await file.stat();
							if (!st.isFile() || st.nlink !== 1) throw new HttpError(404, "Backup not found.");
							res.writeHead(200, {
								"content-type": "application/x-sqlite3",
								"content-length": String(st.size),
								"content-disposition": `attachment; filename="${filename}"`,
								"cache-control": "no-store",
								"x-content-type-options": "nosniff",
							});
							await pipeline(file.createReadStream(), res);
						} finally {
							await file.close();
						}
						return true;
					}
					if (method === "DELETE") {
						let deleted: boolean;
						try {
							deleted = deleteBackupFile(db, filename);
						} catch (error) {
							throw new HttpError(400, error instanceof Error ? error.message : "Invalid backup filename.");
						}
						if (!deleted) throw new HttpError(404, "Backup not found.");
						sendJson(res, 200, { ok: true });
						return true;
					}
				}

				if (method === "GET" && path === "/api/export") {
					const bundle = await exportTomeArchive(db, runtime.store);
					const dateSlug = new Date().toISOString().slice(0, 10);
					const json = JSON.stringify(bundle, null, 2);
					res.writeHead(200, {
						"content-type": "application/json; charset=utf-8",
						"content-disposition": `attachment; filename="tome-export-${dateSlug}.json"`,
						"cache-control": "no-store",
						"x-content-type-options": "nosniff",
					});
					res.end(json);
					return true;
				}

				if (method === "POST" && path === "/api/import") {
					const raw = parseSchema(Type.Record(Type.String(), Type.Unknown()), await readJsonBody(req));
					const payload = "archive" in raw ? raw.archive : raw;
					const verifyChecksum = raw.verifyChecksum !== false;
					try {
						const summary = await runtime.importSavedTools((importTool) =>
							importTomeArchive(db, runtime.store, payload, { verifyChecksum, importTool }),
						);
						sendJson(res, 200, summary);
						return true;
					} catch (error) {
						throw new HttpError(400, error instanceof Error ? error.message : "Invalid archive.");
					}
				}

				return false;
			},
		};
	},
};
