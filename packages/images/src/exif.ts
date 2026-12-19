const textAt = (bytes: Uint8Array, offset: number, text: string): boolean =>
	[...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
const exif = (bytes: Uint8Array, at: number) => textAt(bytes, at, "Exif\0\0");

function tiffRange(bytes: Uint8Array): { readonly offset: number; readonly end: number } | undefined {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes[0] === 255 && bytes[1] === 216) {
		for (let offset = 2; offset + 2 <= bytes.length; ) {
			if (bytes[offset] !== 255) return undefined;
			const marker = view.getUint8(offset + 1);
			if (marker === 255) {
				offset++;
				continue;
			}
			if (marker === 0x00 || marker === 0xd9 || marker === 0xda) return undefined;
			if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
				offset += 2;
				continue;
			}
			if (offset + 4 > bytes.length) return undefined;
			const length = view.getUint16(offset + 2);
			if (length < 2) return undefined;
			if (marker === 225 && length >= 8 && exif(bytes, offset + 4)) {
				return { offset: offset + 10, end: Math.min(bytes.length, offset + 2 + length) };
			}
			offset += 2 + length;
		}
	} else if (textAt(bytes, 0, "RIFF") && textAt(bytes, 8, "WEBP")) {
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
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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
			const orientation = view.getUint16(entry + 8, little);
			return orientation >= 1 && orientation <= 8 ? orientation : 1;
		}
	}
	return 1;
}
