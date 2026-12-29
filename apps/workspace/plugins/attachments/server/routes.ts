import { chatWidget, maxAttachmentBytes, maxWidgetPacketBytes, canPreviewText, inlineImage } from "@tome/shared";
import { syncWidget, widgetResources } from "./widget-collaboration.js";
import { widgetActions } from "./widget-actions.js";
import { matchesWidget, widgetObject } from "./widgets.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { open } from "node:fs/promises";
import {
	type ApiRequest,
	objectRoute,
	safeDecodeParam,
	HttpError,
	sendJson,
	readJsonBody,
	parseSchema,
} from "@tome/kit/http";
import { saveAttachment } from "./save-attachment.js";
import { constants } from "node:fs";
import { isUtf8 } from "node:buffer";
import { pipeline } from "node:stream/promises";

import { Type } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";

async function handleAttachmentRequest({ req, res, url, method }: ApiRequest, liveDb: TomeDb): Promise<boolean> {
	const path = url.pathname;
	if (method === "GET" && path === "/api/attachments") {
		sendJson(
			res,
			200,
			await liveDb.listChatFiles(
				url.searchParams.get("q")?.trim() ?? "",
				url.searchParams.get("origin") || undefined,
			),
		);
		return true;
	}
	if (method === "POST" && path === "/api/attachments") {
		const body = parseSchema(
			Type.Object({
				channelId: Type.Union([Type.String(), Type.Null()], { default: null }),
				filename: Type.String({ trim: true, minLength: 1, maxLength: 200 }),
				mimeType: Type.String({ trim: true, minLength: 1, maxLength: 120 }),
				dataBase64: Type.String({ minLength: 1 }),
			}),
			await readJsonBody(req),
		);
		const buffer = Buffer.from(body.dataBase64, "base64");
		if (buffer.length > maxAttachmentBytes) {
			throw new HttpError(413, `Attachment exceeds ${maxAttachmentBytes / (1024 * 1024)} MiB limit.`);
		}
		if (buffer.toString("base64") !== body.dataBase64) throw new HttpError(400, "Invalid attachment encoding.");
		const att = await saveAttachment(
			liveDb,
			{ origin: "upload", channelId: body.channelId, filename: body.filename, mimeType: body.mimeType },
			buffer,
		);
		sendJson(res, 201, {
			id: att.id,
			channelId: att.channelId,
			filename: att.filename,
			mimeType: att.mimeType,
			sizeBytes: att.sizeBytes,
			modality: att.modality,
			url: att.url,
			createdAt: att.createdAt,
		});
		return true;
	}

	const file = path.match(/^\/api\/attachments\/([^/]+)(\/preview)?$/);
	if (method !== "GET" || !file) return false;
	const att = await liveDb.getAttachment(safeDecodeParam(file[1]));
	const missing = new HttpError(404, "Attachment not found.");
	if (!att) throw missing;
	if (file[2] && !canPreviewText(att.filename)) return false;
	const input = await open(att.diskPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(
		() => {
			throw missing;
		},
	);
	try {
		const st = await input.stat();
		if (!st.isFile() || st.nlink !== 1) throw missing;
		if (file[2]) {
			if (st.size > 256 * 1024) throw new HttpError(422, "Text preview is limited to 256 KiB.");
			const content = Buffer.alloc(st.size);
			let offset = 0;
			while (offset < content.length) {
				const { bytesRead } = await input.read(content, offset, content.length - offset);
				if (!bytesRead) throw missing;
				offset += bytesRead;
			}
			if (content.includes(0) || !isUtf8(content)) throw new HttpError(422, "This file contains binary data.");
			const widget = /\.html?$/i.test(att.filename) && (await matchesWidget(liveDb.sqlite, att.id, content));
			sendJson(res, 200, { text: content.toString("utf8"), ...(widget ? { widget: true } : {}) });
			return true;
		}
		const inlineSafe = inlineImage(att.mimeType);
		const filename = att.filename.replace(/["\\/\r\n\p{Surrogate}]/gu, "_");
		const safeFilename = filename.replace(/[^\x20-\x7e]/g, "_");
		const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
		res.writeHead(200, {
			"content-type": inlineSafe ? att.mimeType : "application/octet-stream",
			"content-length": String(st.size),
			"content-disposition": `${inlineSafe ? "inline" : "attachment"}; filename="${safeFilename}"; filename*=UTF-8''${encoded}`,
			"x-content-type-options": "nosniff",
			"cache-control": "no-store",
		});
		await pipeline(input.createReadStream(), res);
		return true;
	} finally {
		await input.close();
	}
}

export const attachmentsApp: AppExtension = {
	name: "attachments",
	toolGroups: ["models", "widgets"],
	start({ db, objects, events, options }) {
		const widgets = widgetObject(db.sqlite, objects, events);
		const widget = objectRoute(widgets, { limit: maxWidgetPacketBytes });
		const actions = widgetActions(db);
		const detach = events.observe((event) => {
			if (event.type === "channel.deleted") actions.clear(event.channelId);
		});
		return {
			objects: [widgets],
			resources: widgetResources,
			close() {
				detach();
				actions.clear();
			},
			async handle(request) {
				const match = /^\/api\/attachments\/([^/]+)\/widget(\/live|\/actions)?$/.exec(request.url.pathname);
				if (!match) return handleAttachmentRequest(request, db);
				const key = safeDecodeParam(match[1]);
				if (match[2] === "/actions") {
					if (options.disabledExtensions?.includes("widgets")) return false;
					await actions.handle(request, key, () => objects?.invalidate(chatWidget, key));
					return true;
				}
				if (match[2]) {
					await syncWidget(request, db.sqlite, request, key, db.attachmentsDir, objects);
					return true;
				}
				await widget(request, request, key, request.device ?? "host");
				if (request.method === "POST") objects?.invalidate(chatWidget, key);
				return true;
			},
		};
	},
};
