import { constants } from "node:fs";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { type Static, Type } from "typebox";
import { inlineImage, type AttachmentSummary } from "@tome/shared";
import type { TomeDb, StoredAttachment } from "../../../src/storage/database.js";
import { HttpError } from "../../../src/http/http-body.js";
import { sha256Hex } from "../../../src/security.js";

export const Upload = Type.Object(
	{
		filename: Type.String({ minLength: 1, maxLength: 200 }),
		mimeType: Type.String({ minLength: 1, maxLength: 120 }),
		createdAt: Type.String({ maxLength: 64 }),
		data: Type.String(),
	},
	{ additionalProperties: false },
);
type TransferFile = Static<typeof Upload>;
export const maxUploads = 64;
const limit = 10 * 1024 * 1024;

export async function captureUploads(db: TomeDb, channelId: string, files: readonly AttachmentSummary[]) {
	const result: TransferFile[] = [];
	let remaining = limit;
	for (const { id } of files) {
		const file = await db.getAttachment(id);
		if (!file || file.channelId !== channelId)
			throw new HttpError(409, "This upload is no longer attached to the conversation.");
		if (file.sizeBytes > remaining) throw new HttpError(413, "Uploads exceed the 10 MiB transfer limit.");
		remaining -= file.sizeBytes;
		const handle = await open(file.diskPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const stat = await handle.stat();
			if (!stat.isFile() || stat.size !== file.sizeBytes)
				throw new HttpError(409, "An upload changed. Check the file before transferring.");
			const data = await handle.readFile();
			if (data.length !== file.sizeBytes) throw new HttpError(409, "Upload changed while reading.");
			result.push({
				filename: file.filename,
				mimeType: file.mimeType,
				createdAt: file.createdAt,
				data: data.toString("base64"),
			});
		} finally {
			await handle.close();
		}
	}
	return result;
}

export async function restoreUploads(db: TomeDb, digest: string, files: readonly TransferFile[]) {
	const uploads: StoredAttachment[] = [];
	const summaries: AttachmentSummary[] = [];
	let remaining = limit;
	for (const [index, { filename, mimeType, data, createdAt }] of files.entries()) {
		const bytes = Buffer.from(data, "base64");
		remaining -= bytes.length;
		if (remaining < 0 || bytes.toString("base64") !== data) throw new HttpError(400, "Invalid transfer upload.");
		const key = sha256Hex(`${digest}:${index}`);
		const id = `att-${key.slice(0, 12)}`;
		const diskPath = join(db.attachmentsDir, `transfer-${key}`);
		const summary: AttachmentSummary = {
			id,
			channelId: null,
			filename,
			mimeType,
			sizeBytes: bytes.length,
			modality: inlineImage(mimeType) ? "image" : "document",
			url: `/api/attachments/${id}`,
			createdAt,
		};
		const temp = `${diskPath}-${randomUUID()}`;
		try {
			await writeFile(temp, bytes, { mode: 0o600, flag: "wx" });
			await rename(temp, diskPath);
		} finally {
			await rm(temp, { force: true });
		}
		uploads.push({ ...summary, diskPath });
		summaries.push(summary);
	}
	return { uploads, summaries };
}
