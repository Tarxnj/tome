export const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export const textAt = (bytes: Uint8Array, offset: number, text: string) =>
	[...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));

/** Inspect only the headers before the image data. The last segment can be a partial range read. */
export function* jpegSegments(bytes: Uint8Array) {
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
	const view = viewOf(bytes);
	for (let at = 2; at + 2 <= bytes.length; ) {
		if (bytes[at] !== 0xff) return;
		const marker = view.getUint8(at + 1);
		if (marker === 0xff) {
			at++;
			continue;
		}
		if (marker === 0 || marker === 0xd9 || marker === 0xda) return;
		at += 2;
		if (marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) continue;
		if (at + 2 > bytes.length) return;
		const length = view.getUint16(at);
		if (length < 2) return;
		yield { marker, start: at + 2, end: Math.min(bytes.length, at + length) };
		at += length;
	}
}
