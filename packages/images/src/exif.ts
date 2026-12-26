import { jpegSegments, textAt, viewOf } from "./headers.ts";

const exif = (bytes: Uint8Array, at: number) => textAt(bytes, at, "Exif\0\0");

function tiffRange(bytes: Uint8Array): { readonly offset: number; readonly end: number } | undefined {
	const view = viewOf(bytes);
	for (const { marker, start, end } of jpegSegments(bytes)) {
		if (marker === 0xe1 && end >= start + 6 && exif(bytes, start)) return { offset: start + 6, end };
	}
	if (textAt(bytes, 0, "RIFF") && textAt(bytes, 8, "WEBP")) {
		for (let offset = 12; offset + 8 <= bytes.length; ) {
			const size = view.getUint32(offset + 4, true);
			if (textAt(bytes, offset, "EXIF")) {
				const start = offset + 8;
				const end = Math.min(bytes.length, start + size);
				return { offset: size >= 6 && exif(bytes, start) ? start + 6 : start, end };
			}
			offset += 8 + size + (size % 2);
		}
	}
	return undefined;
}

export function exifOrientation(bytes: Uint8Array): number {
	const range = tiffRange(bytes);
	if (!range) return 1;
	const { offset, end } = range;
	if (offset + 8 > end) return 1;
	const view = viewOf(bytes);
	const little = bytes[offset] === 73 && bytes[offset + 1] === 73;
	const big = bytes[offset] === 77 && bytes[offset + 1] === 77;
	if ((!little && !big) || view.getUint16(offset + 2, little) !== 42) return 1;
	const directory = offset + view.getUint32(offset + 4, little);
	if (directory + 2 > end) return 1;
	const count = view.getUint16(directory, little);
	for (let index = 0; index < count; index++) {
		const entry = directory + 2 + index * 12;
		if (entry + 12 > end) return 1;
		if (view.getUint16(entry, little) === 0x112) {
			if (view.getUint16(entry + 2, little) !== 3 || view.getUint32(entry + 4, little) !== 1) return 1;
			const orientation = view.getUint16(entry + 8, little);
			return orientation >= 1 && orientation <= 8 ? orientation : 1;
		}
	}
	return 1;
}
