import { detectSupportedImageMimeType, imageDimensions } from "@tome/images";
import type { ImageContent } from "@tome/ai";
import { modelImage } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { readStableFile } from "@tome/kit/files";
import { saveAttachments, sharedFile } from "../../attachments/server/save-attachment.js";

export const modelImageByteLimit = 20 * 1024 * 1024;
const extensions = new Map([
	["image/png", "png"],
	["image/jpeg", "jpg"],
	["image/gif", "gif"],
	["image/webp", "webp"],
]);

export function checkedFormat(data: Buffer, mime: string) {
	const type = mime.toLowerCase() === "image/jpg" ? "image/jpeg" : mime.toLowerCase();
	const ext = extensions.get(type);
	const size = imageDimensions(data, type);
	if (
		!ext ||
		detectSupportedImageMimeType(data) !== type ||
		!size ||
		!size.height ||
		!size.width ||
		size.width * size.height > 64_000_000
	)
		throw new Error("Unsupported image. Use a PNG, JPEG, GIF or WebP within 64 megapixels.");
	return { mimeType: type, ext };
}

export async function referenceImages(db: TomeDb, channelId: string, ids: readonly string[] = []) {
	const images: ImageContent[] = [];
	let remaining = modelImageByteLimit;
	for (const id of ids) {
		const file = await db.getAttachment(id);
		if (!file || file.channelId !== channelId || !modelImage(file.mimeType))
			throw new Error("Select an image from this conversation.");
		remaining -= file.sizeBytes;
		if (remaining < 0) throw new Error("Reference images must total at most 20 MB.");
		const data = await readStableFile(file.diskPath, 20).catch(() => undefined);
		if (!data || data.length !== file.sizeBytes) throw new Error("The image is missing or changed. Attach it again.");
		const { mimeType } = checkedFormat(data, file.mimeType);
		images.push({ type: "image", data: data.toString("base64"), mimeType });
	}
	return images;
}

export async function storeImages(db: TomeDb, channelId: string, images: ImageContent[]) {
	if (images.length < 1 || images.length > 8) throw new Error("Expected one to eight images.");
	let remaining = modelImageByteLimit;
	const files = images.map(({ data: body, mimeType }, index) => {
		if (body.length > Math.ceil(remaining / 3) * 4) throw new Error("Images exceed 20 MB.");
		const data = Buffer.from(body, "base64");
		remaining -= data.length;
		if (remaining < 0 || data.toString("base64") !== body) throw new Error("Invalid image data.");
		const format = checkedFormat(data, mimeType);
		return { filename: `generated-${index + 1}.${format.ext}`, mimeType: format.mimeType, data };
	});
	const saved = await saveAttachments(db, { channelId, origin: "artifact" }, files);
	return saved.map(sharedFile);
}
