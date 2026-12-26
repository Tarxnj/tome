/** Raster formats accepted by base64 message blocks and inline image bytes. */
export function inlineImageFormat(mimeType: string) {
	const mime = mimeType.trim().toLowerCase();
	const format = mime.slice(6);
	if (mime.startsWith("image/")) {
		if (format === "jpg") return "jpeg";
		if (format === "jpeg" || format === "png" || format === "gif" || format === "webp") return format;
	}
	throw new Error("Unknown image type. Use JPEG, PNG, GIF or WebP.");
}
