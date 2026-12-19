import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { isUtf8 } from "node:buffer";
import { previewDraft, type ServerEvent } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, sendJson, safeDecodeParam } from "../../../src/http/http-body.js";
import { assertWithinWorkspace } from "../../../src/security.js";
import { outputRevision, visualFile } from "./output-watcher.js";

type PreviewUpdate = Extract<ServerEvent, { type: "preview.updated" }>;

export const previewApp: AppExtension = {
	name: "preview",
	start({ events, db, options, previews: apps }) {
		if (!apps) throw new Error("Preview service is unavailable.");
		const latest = new Map<string, PreviewUpdate>();
		const close = events.observe((event) => {
			if (event.type === "channel.deleted") {
				latest.delete(event.channelId);
				void apps.stop(event.channelId);
			}
			if (event.type !== "preview.updated" || !visualFile.test(event.path)) return;
			latest.delete(event.channelId);
			latest.set(event.channelId, event);
			if (latest.size > 256) {
				const first = latest.keys().next();
				if (!first.done) latest.delete(first.value);
			}
		});
		return {
			async close() {
				close();
				await apps.close();
			},
			async handle(request) {
				const { res, url, method, device } = request;
				const run = /^\/api\/channels\/([^/]+)\/preview\/app$/.exec(url.pathname);
				if (run) {
					if (options.disabledApps?.includes("computer")) return false;
					res.setHeader("Cache-Control", "no-store");
					await apps.handle(request, safeDecodeParam(run[1]), device);
					return true;
				}
				const match = url.pathname.match(/^\/api\/channels\/([^/]+)\/preview(?:\/([a-f0-9]{64}))?$/);
				if (method !== "GET" || !match) return false;
				const id = safeDecodeParam(match[1]);
				const item = latest.get(id);
				res.setHeader("Cache-Control", "no-store");
				if (!match[2]) {
					sendJson(res, 200, item ? previewDraft(item) : null);
					return true;
				}
				const missing = new HttpError(404, "This draft changed or is no longer available.");
				if (!item || basename(item.path) === "package.json" || item.revision !== match[2]) throw missing;
				const chat = await db.getChannel(id);
				const agent = chat && (await db.getAgent(chat.agentId, id));
				if (!agent || agent.projectMachine) throw missing;
				let data: Buffer;
				try {
					const file = assertWithinWorkspace(agent.workspaceDir, item.path, db.sensitiveInternalPaths(), db);
					if (file !== resolve(agent.workspaceDir, item.path)) throw missing;
					const input = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
					try {
						const stat = await input.stat({ bigint: true });
						if (
							!stat.isFile() ||
							stat.nlink !== 1n ||
							stat.size > 20n * 1024n * 1024n ||
							outputRevision(stat) !== item.revision
						)
							throw missing;
						data = Buffer.alloc(Number(stat.size));
						let offset = 0;
						while (offset < data.length) {
							const { bytesRead } = await input.read(data, offset, data.length - offset, offset);
							if (!bytesRead) throw missing;
							offset += bytesRead;
						}
						if (outputRevision(await input.stat({ bigint: true })) !== item.revision) throw missing;
					} finally {
						await input.close();
					}
				} catch {
					throw missing;
				}
				const filename = basename(item.path);
				if (url.searchParams.has("download") || /\.pdf$/i.test(filename)) {
					res.writeHead(200, {
						"Content-Type": "application/octet-stream",
						"X-Content-Type-Options": "nosniff",
						"Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
					});
					res.end(data);
				} else {
					if (data.length > 256 * 1024 || !isUtf8(data) || data.includes(0))
						throw new HttpError(422, "Preview supports UTF-8 pages up to 256 KiB.");
					sendJson(res, 200, { text: data.toString("utf8") });
				}
				return true;
			},
		};
	},
};
