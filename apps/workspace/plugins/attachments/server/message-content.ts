import type { ImageContent, UserMessage } from "@tome/ai";
import type { StoredAttachment } from "../../../src/storage/database.js";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { HttpError } from "../../../src/http/http-body.js";

export function supportsWorkingCopy(filename: string) {
	return /\.(?:docx|xlsx)$/i.test(filename);
}

function looksBinary(buf: Buffer, mimeType: string): boolean {
	const mediaType = mimeType.toLowerCase().split(";", 1)[0]?.trim();
	return (
		buf.subarray(0, 4096).includes(0) ||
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
): Promise<UserMessage["content"]> {
	const parts: ImageContent[] = [];
	let textBody = content.trim();
	const docNotes: string[] = [];

	for (const att of attachments) {
		try {
			const rawBuf = await readFile(att.diskPath);
			if (att.modality === "image") {
				parts.push({ type: "image", data: rawBuf.toString("base64"), mimeType: att.mimeType });
			} else if (
				workspace !== undefined &&
				supportsWorkingCopy(att.filename) &&
				rawBuf.length >= 22 &&
				rawBuf.toString("latin1", 0, 4) === "PK\x03\x04"
			) {
				const path = await documentWorkingCopy(att, workspace);
				docNotes.push(
					`[Attached document: ${att.filename}. Working copy: ${JSON.stringify(path)}. Use available tools to inspect or edit the copy. Preserve formatting and formulas and share changes with send_file.]`,
				);
			} else if (looksBinary(rawBuf, att.mimeType)) {
				docNotes.push(`[Attached binary file: ${att.filename} (${att.mimeType}, ${att.sizeBytes} bytes)]`);
			} else {
				docNotes.push(`[Attached file: ${att.filename}]\n${rawBuf.toString("utf8").slice(0, 12_000)}`);
			}
		} catch {
			throw new HttpError(400, "An attachment is unavailable. Please reattach the file.");
		}
	}

	if (docNotes.length > 0) {
		textBody = [textBody, ...docNotes].filter(Boolean).join("\n\n");
	}
	const fullText = `${skillPrefix}${textBody}`.trim();
	const text = fullText || "(attachment)";

	return parts.length ? [{ type: "text", text }, ...parts] : text;
}

async function documentWorkingCopy(file: StoredAttachment, workspace: string) {
	const folder = await mkdtemp(join(workspace, "document-"));
	const target = join(
		folder,
		basename(file.filename)
			.replace(/[^\p{L}\p{N}._ -]/gu, "_")
			.replace(/^\.+/, "_"),
	);
	try {
		await copyFile(file.diskPath, target);
		return relative(workspace, target);
	} catch (error) {
		await rm(folder, { recursive: true, force: true });
		throw error;
	}
}
