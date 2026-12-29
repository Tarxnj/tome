import { Buffer } from "node:buffer";

function dimensions(width: number, height: number) {
	if (!width || !height || width > 8192 || height > 8192 || width * height > 16777216)
		throw new RangeError("Terminal image dimensions are too large.");
	return { width, height };
}
function pngDimensions(bytes: Buffer) {
	if (
		bytes.length < 33 ||
		!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
		bytes.readUInt32BE(8) !== 13 ||
		bytes.toString("latin1", 12, 16) !== "IHDR"
	)
		return;
	const size = dimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
	let data = false;
	for (let offset = 33; offset + 12 <= bytes.length; ) {
		const length = bytes.readUInt32BE(offset);
		const kind = bytes.toString("latin1", offset + 4, offset + 8);
		offset += length + 12;
		if (kind === "acTL" || kind === "IHDR") return;
		if (kind === "IDAT" && length) data = true;
		if (kind === "IEND") return data && !length && offset === bytes.length ? size : undefined;
	}
	return undefined;
}

// Locate the frame and first scan without decoding the image or inspecting compressed data.
function jpegDimensions(bytes: Buffer) {
	const end = bytes.length - 2;
	if (end < 2 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(end) !== 0xffd9) return;
	let size: ReturnType<typeof dimensions> | undefined;
	for (let index = 2; index < end; ) {
		if (bytes[index++] !== 0xff) return;
		while (bytes[index] === 0xff) index++;
		if (index + 3 > end) return;
		const marker = bytes.readUInt8(index++);
		if (marker === 0 || marker === 0xd8 || marker === 0xd9) return;
		if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
		const length = bytes.readUInt16BE(index);
		if (length < 2 || index + length >= end) return;
		if (marker === 0xda) {
			if (length < 8 || length !== 6 + 2 * bytes.readUInt8(index + 2)) return;
			return size;
		}
		if (marker >= 0xc0 && marker <= 0xc2) {
			if (size || length < 11 || bytes[index + 2] !== 8 || length !== 8 + 3 * bytes.readUInt8(index + 7)) return;
			size = dimensions(bytes.readUInt16BE(index + 5), bytes.readUInt16BE(index + 3));
		}
		index += length;
	}
	return undefined;
}

function paletteSize(flags: number) {
	return flags & 128 ? 6 << (flags & 7) : 0;
}

function gifDimensions(bytes: Buffer) {
	if (bytes.length < 14 || !/^GIF8[79]a$/.test(bytes.toString("latin1", 0, 6))) return;
	const size = dimensions(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
	let offset = 13 + paletteSize(bytes.readUInt8(10));
	let found = false;
	while (offset < bytes.length) {
		const block = bytes[offset++];
		if (block === 0x3b) return found && offset === bytes.length ? size : undefined;
		if (block === 0x2c) {
			if (found || offset + 9 > bytes.length) return;
			const width = bytes.readUInt16LE(offset + 4),
				height = bytes.readUInt16LE(offset + 6);
			if (
				!width ||
				!height ||
				bytes.readUInt16LE(offset) + width > size.width ||
				bytes.readUInt16LE(offset + 2) + height > size.height
			)
				return;
			offset += 9 + paletteSize(bytes.readUInt8(offset + 8));
			if (
				offset + 2 > bytes.length ||
				bytes.readUInt8(offset) < 2 ||
				bytes.readUInt8(offset) > 8 ||
				!bytes[offset + 1]
			)
				return;
			offset++;
			found = true;
		} else if (block === 0x21) offset++;
		else return;
		// Both a GIF extension and pixel data end with a zero-length sub-block.
		while (offset < bytes.length && bytes[offset]) offset += bytes.readUInt8(offset) + 1;
		offset++;
	}
	return undefined;
}

function webpDimensions(bytes: Buffer) {
	if (
		bytes.length < 26 ||
		bytes.toString("latin1", 0, 4) !== "RIFF" ||
		bytes.toString("latin1", 8, 12) !== "WEBP" ||
		bytes.readUInt32LE(4) !== bytes.length - 8
	)
		return;
	let size: ReturnType<typeof dimensions> | undefined;
	let canvas: ReturnType<typeof dimensions> | undefined;
	for (let offset = 12; offset < bytes.length; ) {
		if (offset + 8 > bytes.length) return;
		const tag = bytes.toString("latin1", offset, offset + 4);
		const length = bytes.readUInt32LE(offset + 4);
		const start = offset + 8;
		offset = start + length + (length & 1);
		if (offset > bytes.length || tag === "ANIM" || tag === "ANMF") return;
		if (tag === "VP8X") {
			if (start !== 20 || length !== 10 || bytes.readUInt8(start) & 2) return;
			canvas = dimensions(1 + bytes.readUIntLE(start + 4, 3), 1 + bytes.readUIntLE(start + 7, 3));
		} else if (tag === "VP8L") {
			if (size || length < 5 || bytes[start] !== 0x2f) return;
			const frame = bytes.readUInt32LE(start + 1);
			size = dimensions(1 + (frame & 0x3fff), 1 + ((frame >>> 14) & 0x3fff));
		} else if (tag === "VP8 ") {
			if (size || length < 10 || bytes.readUIntBE(start + 3, 3) !== 0x9d012a) return;
			size = dimensions(bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff);
		}
	}
	if (canvas && (size?.width !== canvas.width || size.height !== canvas.height)) return;
	return size;
}

/** Allow one bounded frame. The terminal decodes the compressed pixels. */
export function imageMetadata(bytes: Buffer) {
	const png = pngDimensions(bytes);
	if (png) return { ...png, png: true };
	const other = jpegDimensions(bytes) ?? gifDimensions(bytes) ?? webpDimensions(bytes);
	return other && { ...other, png: false };
}
