import { modelImage, inlineImage } from "@tome/shared";
import type { ImageContent, UserMessage } from "@tome/ai";
import { fileExcerpt } from "../../../src/file-excerpt.js";
import type { StoredAttachment } from "../../../src/storage/database.js";
import { isUtf8 } from "node:buffer";
import { readStableFile } from "@tome/kit/files";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, extname, join, relative } from "node:path";
import { HttpError } from "@tome/kit/http";

export function supportsWorkingCopy(filename: string) {
	return /\.(?:docx|xlsx)$/i.test(filename);
}

function workingCopyName(filename: string) {
	const name = basename(filename)
		.replace(/[^\p{L}\p{N}._ -]/gu, "_")
		.replace(/^\.+/, "_");
	// A 200-character upload name can exceed the filesystem's 255-byte component limit.
	const bytes = Buffer.from(name);
	if (bytes.length <= 255) return name;
	const extension = extname(name);
	const prefix = bytes.subarray(0, 255 - Buffer.byteLength(extension));
	return new TextDecoder().decode(prefix, { stream: true }) + extension;
}

function looksBinary(buf: Buffer, mimeType: string): boolean {
	const mediaType = mimeType.toLowerCase().split(";", 1)[0]?.trim();
	return (
		buf.includes(0) ||
		!isUtf8(buf) ||
		buf.toString("latin1", 0, 5) === "%PDF-" ||
		buf.toString("latin1", 0, 4) === "PK\x03\x04" ||
		mediaType?.startsWith("application/vnd.openxmlformats-officedocument.") === true ||
		mediaType === "application/pdf" ||
		mediaType === "application/zip" ||
		mediaType === "application/gzip"
	);
}

export async function messageWithAttachments(
	content: string,
	skillPrefix: string,
	attachments: readonly StoredAttachment[],
	workspace: string | undefined,
	contextImages: readonly ImageContent[] = [],
): Promise<UserMessage["content"]> {
	const parts = [...contextImages];
	const docNotes = [content.trim()];
	const copies: string[] = [];

	try {
		for (const att of attachments) {
			const rawBuf = await readStableFile(att.diskPath, 20);
			if (att.modality === "image" && modelImage(att.mimeType)) {
				docNotes.push(`[Image ${parts.length + 1}: ${att.id}]`);
				parts.push({ type: "image", data: rawBuf.toString("base64"), mimeType: att.mimeType });
			} else if (
				workspace !== undefined &&
				supportsWorkingCopy(att.filename) &&
				rawBuf.length >= 22 &&
				rawBuf.toString("latin1", 0, 4) === "PK\x03\x04"
			) {
				const folder = await mkdtemp(join(workspace, "document-"));
				copies.push(folder);
				const target = join(folder, workingCopyName(att.filename));
				await writeFile(target, rawBuf, { mode: 0o600, flag: "wx" });
				const path = relative(workspace, target);
				docNotes.push(
					`[Attached document: ${att.filename}. Working copy: ${JSON.stringify(path)}. Use available tools to inspect or edit the copy. Preserve formatting and formulas and share changes with send_file.]`,
				);
			} else if (inlineImage(att.mimeType) || looksBinary(rawBuf, att.mimeType)) {
				docNotes.push(`[Attached binary file: ${att.filename} (${att.mimeType}, ${att.sizeBytes} bytes)]`);
			} else {
				const excerpt = fileExcerpt(rawBuf.toString("utf8"));
				docNotes.push(`[Attached file: ${att.filename}${excerpt.truncated ? ", truncated" : ""}]\n${excerpt.text}`);
			}
		}
	} catch {
		await Promise.allSettled(copies.map((folder) => rm(folder, { recursive: true, force: true })));
		throw new HttpError(400, "An attachment is unavailable. Please reattach the file.");
	}

	const text = `${skillPrefix}${docNotes.filter(Boolean).join("\n\n")}`.trim() || "(attachment)";
	return parts.length ? [{ type: "text", text }, ...parts] : text;
}
