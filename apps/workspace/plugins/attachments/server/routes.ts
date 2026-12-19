import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { canPreviewText, inlineImage } from "@tome/shared";
import { open } from "node:fs/promises";
import {
	type ApiRequest,
	safeDecodeParam,
	HttpError,
	sendJson,
	readJsonBody,
	parseSchema,
} from "../../../src/http/http-body.js";
import { randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
		if (buffer.length > 20 * 1024 * 1024) {
			throw new HttpError(413, "Attachment exceeds 20 MB limit.");
		}
		const safeName = body.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
		mkdirSync(liveDb.attachmentsDir, { recursive: true });
		const diskPath = join(liveDb.attachmentsDir, `${Date.now()}-${randomUUID().slice(0, 8)}-${safeName}`);
		writeFileSync(diskPath, buffer, { mode: 0o600 });
		const modality = inlineImage(body.mimeType) ? "image" : "document";
		const att = await liveDb.createAttachment({
			origin: "upload",
			channelId: body.channelId,
			filename: body.filename,
			mimeType: body.mimeType,
			sizeBytes: buffer.length,
			modality,
			diskPath,
		});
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

	const previewMatch = path.match(/^\/api\/attachments\/([^/]+)\/preview$/);
	if (method === "GET" && previewMatch) {
		const att = await liveDb.getAttachment(safeDecodeParam(previewMatch[1]));
		if (!att) throw new HttpError(404, "Attachment not found.");
		if (canPreviewText(att.filename)) {
			const input = await open(att.diskPath, "r");
			try {
				const bytes = Buffer.alloc(256 * 1024 + 1);
				let bytesRead = 0;
				while (bytesRead < bytes.length) {
					const read = await input.read(bytes, bytesRead, bytes.length - bytesRead);
					if (read.bytesRead === 0) break;
					bytesRead += read.bytesRead;
				}
				if (bytesRead === bytes.length) throw new HttpError(422, "Text preview is limited to 256 KiB.");
				const content = bytes.subarray(0, bytesRead);
				if (content.includes(0)) throw new HttpError(422, "This file contains binary data.");
				sendJson(res, 200, { text: content.toString("utf8") });
			} finally {
				await input.close();
			}
			return true;
		}
		return false;
	}
	const attGetMatch = path.match(/^\/api\/attachments\/([^/]+)$/);
	if (method === "GET" && attGetMatch) {
		const att = await liveDb.getAttachment(safeDecodeParam(attGetMatch[1]));
		if (!att || !existsSync(att.diskPath)) throw new HttpError(404, "Attachment not found.");
		const st = statSync(att.diskPath);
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
		await new Promise<void>((resolveStream, rejectStream) => {
			const stream = createReadStream(att.diskPath);
			stream.on("error", rejectStream);
			res.once("close", () => {
				stream.destroy();
				resolveStream();
			});
			stream.on("end", resolveStream);
			stream.pipe(res);
		});
		return true;
	}

	return false;
}

export const attachmentsApp: AppExtension = {
	name: "attachments",
	start: ({ db }) => ({ handle: (request) => handleAttachmentRequest(request, db) }),
};
