import { jpegSegments, textAt, viewOf } from "./headers.ts";

export type ByteSource = { readonly size: number; read(offset: number, length: number): Promise<Uint8Array> };
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const starts = (bytes: Uint8Array, values: readonly number[], at = 0) =>
	values.every((value, index) => bytes[at + index] === value);
const pngHeader = (bytes: Uint8Array) =>
	bytes.length >= 16 && viewOf(bytes).getUint32(8) === 13 && textAt(bytes, 12, "IHDR");

export function detectSupportedImageMimeType(bytes: Uint8Array): string | undefined {
	if (starts(bytes, [255, 216, 255])) return bytes[3] === 247 ? undefined : "image/jpeg";
	if (starts(bytes, PNG)) {
		if (!pngHeader(bytes)) return undefined;
		const view = viewOf(bytes);
		for (let at = 8; at + 8 <= bytes.length; ) {
			if (textAt(bytes, at + 4, "acTL")) return undefined;
			if (textAt(bytes, at + 4, "IDAT")) break;
			const next = at + 12 + view.getUint32(at);
			if (next > bytes.length) break;
			at = next;
		}
		return "image/png";
	}
	if (textAt(bytes, 0, "GIF87a") || textAt(bytes, 0, "GIF89a")) return "image/gif";
	if (textAt(bytes, 0, "RIFF") && textAt(bytes, 8, "WEBP")) return "image/webp";
	if (!textAt(bytes, 0, "BM") || bytes.length < 26) return undefined;
	const view = viewOf(bytes);
	const size = view.getUint32(2, true);
	const pixels = view.getUint32(10, true);
	const dib = view.getUint32(14, true);
	if ((size !== 0 && size < 26) || pixels < 14 + dib || (size !== 0 && pixels >= size)) return undefined;
	const offset = dib === 12 ? 22 : dib >= 40 && dib <= 124 && bytes.length >= 30 ? 26 : -1;
	return offset >= 0 &&
		view.getUint16(offset, true) === 1 &&
		[1, 4, 8, 16, 24, 32].includes(view.getUint16(offset + 2, true))
		? "image/bmp"
		: undefined;
}

async function readHeader(source: ByteSource, offset: number, length: number, minimum: number): Promise<Uint8Array> {
	const available = source.size - offset;
	if (available <= 0) return new Uint8Array();
	let bytes = await source.read(offset, Math.min(length, available));
	const required = Math.min(minimum, available);
	while (bytes.length < required) {
		const more = await source.read(offset + bytes.length, required - bytes.length);
		if (!more.length) break;
		const joined = new Uint8Array(bytes.length + more.length);
		joined.set(bytes);
		joined.set(more, bytes.length);
		bytes = joined;
	}
	return bytes;
}

export async function detectSupportedImageMimeTypeOf(source: ByteSource): Promise<string | undefined> {
	const header = await readHeader(source, 0, 32, 32);
	if (!starts(header, PNG)) return detectSupportedImageMimeType(header);
	if (!pngHeader(header)) return undefined;
	let cache: Uint8Array = new Uint8Array(0);
	let cacheStart = 0;
	for (let at = 8; at + 8 <= source.size; ) {
		if (at < cacheStart || at + 8 > cacheStart + cache.length) {
			cacheStart = at;
			cache = await readHeader(source, at, 65536, 8);
			if (cache.length < 8) break;
		}
		const chunk = cache.subarray(at - cacheStart, at - cacheStart + 8);
		if (textAt(chunk, 4, "acTL")) return undefined;
		if (textAt(chunk, 4, "IDAT")) break;
		const next = at + 12 + viewOf(chunk).getUint32(0);
		if (next > source.size) break;
		at = next;
	}
	return "image/png";
}

export function imageDimensions(
	bytes: Uint8Array,
	mimeType: string,
): { readonly width: number; readonly height: number } | undefined {
	const view = viewOf(bytes);
	switch (mimeType) {
		case "image/bmp": {
			if (detectSupportedImageMimeType(bytes) !== mimeType) return undefined;
			const core = view.getUint32(14, true) === 12;
			const width = core ? view.getUint16(18, true) : view.getInt32(18, true);
			const height = core ? view.getUint16(20, true) : Math.abs(view.getInt32(22, true));
			return width > 0 && height > 0 ? { width, height } : undefined;
		}
		case "image/png":
			return bytes.length < 24 ? undefined : { width: view.getUint32(16), height: view.getUint32(20) };
		case "image/gif":
			return bytes.length < 10 ? undefined : { width: view.getUint16(6, true), height: view.getUint16(8, true) };
		case "image/webp": {
			if (bytes.length < 16) return undefined;
			if (textAt(bytes, 12, "VP8 "))
				return bytes.length < 30
					? undefined
					: { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
			if (textAt(bytes, 12, "VP8L")) {
				if (bytes.length < 25) return undefined;
				const packed = view.getUint32(21, true);
				return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 };
			}
			if (textAt(bytes, 12, "VP8X"))
				return bytes.length < 30
					? undefined
					: {
							width: view.getUint16(24, true) + view.getUint8(26) * 65536 + 1,
							height: view.getUint16(27, true) + view.getUint8(29) * 65536 + 1,
						};
			return undefined;
		}
		case "image/jpeg":
			for (const { marker, start, end } of jpegSegments(bytes)) {
				if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
					if (start + 5 > end) return undefined;
					return { width: view.getUint16(start + 3), height: view.getUint16(start + 1) };
				}
			}
			return undefined;
		default:
			return undefined;
	}
}
