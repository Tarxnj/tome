import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { isAbsolute, join, sep } from "node:path";
import { realpath, stat } from "node:fs/promises";
import type { TomeDb } from "../../../src/storage/database.js";
import { createReadStream, existsSync, lstatSync } from "node:fs";
import { Type } from "typebox";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "../../../src/http/http-body.js";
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
	start({ db, runtime }) {
		const close = scheduleBackups(db);
		return {
			...(close ? { close } : {}),
			async handle({ req, res, method, url }) {
				const path = url.pathname;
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
						if (!existsSync(filePath)) throw new HttpError(404, "Backup not found.");
						const st = lstatSync(filePath);
						if (!st.isFile() || st.isSymbolicLink()) throw new HttpError(404, "Backup not found.");
						res.writeHead(200, {
							"content-type": "application/x-sqlite3",
							"content-length": String(st.size),
							"content-disposition": `attachment; filename="${filename}"`,
							"cache-control": "no-store",
							"x-content-type-options": "nosniff",
						});
						createReadStream(filePath).pipe(res);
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
						const summary = await importTomeArchive(db, runtime.store, payload, {
							verifyChecksum,
							importTool: (tool) => runtime.importSavedTool(tool),
						});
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
