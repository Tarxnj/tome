import { describe, expect, it } from "vitest";
import {
	detectSupportedImageMimeType,
	detectSupportedImageMimeTypeOf,
	fitImage,
	exifOrientation,
	fromBase64,
	imageDimensions,
} from "../src/index.ts";
import { createNodePhotonImages } from "../src/node.ts";

const ONE_BY_ONE_PNG_BYTES = fromBase64(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==",
);

describe("image header and decoder limits", () => {
	it("parses JPEG dimensions and EXIF orientation past standalone markers and rejects invalid TIFF headers", () => {
		const app1Body = new Uint8Array([
			0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x12, 0x01,
			0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
		]);
		const app1Len = app1Body.length + 2;
		const sof0 = new Uint8Array([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0xf0, 0x01, 0x40, 0x01, 0x01, 0x11, 0x00]);
		const jpeg = new Uint8Array([
			0xff,
			0xd8,
			0xff,
			0x01,
			0xff,
			0xe1,
			(app1Len >> 8) & 0xff,
			app1Len & 0xff,
			...app1Body,
			...sof0,
		]);
		expect(imageDimensions(jpeg, "image/jpeg")).toEqual({ width: 320, height: 240 });
		expect(exifOrientation(jpeg)).toBe(6);
		const tag = jpeg.indexOf(0x12);
		for (const [field, byte] of [
			[2, 2],
			[4, 0],
			[4, 3],
		] as const) {
			const malformed = jpeg.slice();
			malformed[tag + field] = byte;
			expect(exifOrientation(malformed)).toBe(1);
		}
		const padded = Uint8Array.of(0xff, 0xd8, 0xff, ...jpeg.subarray(2));
		expect(exifOrientation(padded)).toBe(6);
		const webp = Buffer.concat([
			Buffer.from("RIFF"),
			Buffer.from([22 + app1Body.length, 0, 0, 0]),
			Buffer.from("WEBPJUNK"),
			Buffer.from([1, 0, 0, 0, 1, 0]),
			Buffer.from("EXIF"),
			Buffer.from([app1Body.length, 0, 0, 0]),
			app1Body,
		]);
		expect(exifOrientation(webp)).toBe(6);
		webp[webp.length - 12] = 0;
		expect(exifOrientation(webp)).toBe(1);

		const corruptApp1 = new Uint8Array([
			0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x58, 0x58, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12,
			0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
		]);
		const corruptLen = corruptApp1.length + 2;
		const corruptJpeg = new Uint8Array([
			0xff,
			0xd8,
			0xff,
			0xe1,
			(corruptLen >> 8) & 0xff,
			corruptLen & 0xff,
			...corruptApp1,
		]);
		expect(exifOrientation(corruptJpeg)).toBe(1);
	});

	it("reads big-endian TIFF orientation from a sliced JPEG and ignores invalid or incomplete entries", () => {
		const jpeg = Buffer.from(
			"0000ffd8ffe1001e4578696600004d4d002a000000080001011200030000000100080000",
			"hex",
		).subarray(2);
		expect(exifOrientation(jpeg)).toBe(8);
		expect(exifOrientation(jpeg.subarray(0, -1))).toBe(1);
		jpeg.writeUInt16BE(9, jpeg.length - 4);
		expect(exifOrientation(jpeg)).toBe(1);
	});

	it("rejects misplaced or truncated JPEG segments without reading unrelated bytes as dimensions", () => {
		for (const tag of [
			"ffd800ff",
			"ffd8ffda",
			"ffd8ffe1",
			"ffd8ffe10001",
			"ffd8ffc000060800010002",
			"ffd8ffc00007",
		]) {
			const bytes = Buffer.from(tag, "hex");
			expect(exifOrientation(bytes)).toBe(1);
			expect(imageDimensions(bytes, "image/jpeg")).toBeUndefined();
		}
		const frame = Buffer.from("ffc000070800010002", "hex");
		expect(imageDimensions(Buffer.concat([Buffer.from([0, 0]), frame]), "image/jpeg")).toBeUndefined();
		expect(detectSupportedImageMimeType(Buffer.from("ffd8fff7", "hex"))).toBeUndefined();
	});

	it("keeps byte and stream identification consistent for incomplete or invalid headers", async () => {
		const dib = Buffer.alloc(26);
		dib.write("BM");
		dib.writeUInt32LE(26, 10);
		for (const bytes of [ONE_BY_ONE_PNG_BYTES.subarray(0, 12), dib]) {
			expect(detectSupportedImageMimeType(bytes)).toBeUndefined();
			expect(
				await detectSupportedImageMimeTypeOf({
					size: bytes.length,
					async read(start, length) {
						return bytes.subarray(start, start + Math.min(2, length));
					},
				}),
			).toBeUndefined();
		}
		expect(detectSupportedImageMimeType(ONE_BY_ONE_PNG_BYTES.subarray(0, 16))).toBe("image/png");
		expect(imageDimensions(Buffer.from("GIF89a"), "image/gif")).toBeUndefined();
		for (const tag of ["", "VP8 ", "VP8L", "VP8X"])
			expect(imageDimensions(Buffer.from(`RIFF0000WEBP${tag}`), "image/webp")).toBeUndefined();
	});

	it("keeps the detected media type in an omission notice when an image cannot fit", async () => {
		const processor = await createNodePhotonImages({ worker: false });
		const result = await fitImage(
			ONE_BY_ONE_PNG_BYTES,
			"image/jpeg",
			{ maxBytes: 1, maxHeight: 2, maxWidth: 2 },
			processor,
		);
		expect(result).toEqual({
			kind: "omitted",
			note: "An image (image/png) cannot be prepared for the model and was left out.",
		});
	});

	it("reads dimensions from valid 26-byte lossless WebP (VP8L) images", () => {
		const packed = 15 | (7 << 14);
		const webp = new Uint8Array(26);
		webp.set([0x52, 0x49, 0x46, 0x46, 18, 0, 0, 0], 0);
		webp.set([0x57, 0x45, 0x42, 0x50], 8);
		webp.set([0x56, 0x50, 0x38, 0x4c, 6, 0, 0, 0], 12);
		webp[20] = 0x2f;
		webp[21] = packed & 0xff;
		webp[22] = (packed >> 8) & 0xff;
		webp[23] = (packed >> 16) & 0xff;
		webp[24] = (packed >> 24) & 0xff;
		expect(imageDimensions(webp, "image/webp")).toEqual({ width: 16, height: 8 });
	});

	it("stops scanning truncated PNG ByteSources immediately on short reads", async () => {
		let reads = 0;
		const mime = await detectSupportedImageMimeTypeOf({
			size: 100_000,
			async read(offset, length) {
				reads++;
				if (offset === 0) return ONE_BY_ONE_PNG_BYTES.subarray(0, Math.min(length, 32));
				return new Uint8Array(0);
			},
		});
		expect(mime).toBe("image/png");
		expect(reads).toBeLessThanOrEqual(3);
	});

	it("returns undefined instead of looping or violating bounds on zero or invalid Photon limits", async () => {
		const processor = await createNodePhotonImages({ worker: false });
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", { maxWidth: 0, maxHeight: 100, maxBytes: 1000 }),
		).toBeUndefined();
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", { maxWidth: 0.5, maxHeight: 100, maxBytes: 1000 }),
		).toBeUndefined();
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", { maxWidth: 100, maxHeight: 0, maxBytes: 1000 }),
		).toBeUndefined();
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", { maxWidth: 100, maxHeight: 100, maxBytes: 0 }),
		).toBeUndefined();
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", {
				maxWidth: Number.NaN,
				maxHeight: 100,
				maxBytes: 1000,
			}),
		).toBeUndefined();
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", {
				maxWidth: 100,
				maxHeight: Number.NaN,
				maxBytes: 1000,
			}),
		).toBeUndefined();
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", {
				maxWidth: 100,
				maxHeight: 100,
				maxBytes: Number.NaN,
			}),
		).toBeUndefined();
		expect(
			await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", { maxWidth: 1.5, maxHeight: 1.5, maxBytes: 1000 }),
		).toBeDefined();
	});

	it("bounds EXIF TIFF parsing strictly to the APP1 segment and WebP EXIF chunk", () => {
		const app1HeaderOnly = new Uint8Array([
			0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
		]);
		const trailingFakeIfd = new Uint8Array([
			0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
		]);
		const app1Len = app1HeaderOnly.length + 2;
		const jpeg = new Uint8Array([
			0xff,
			0xd8,
			0xff,
			0xe1,
			(app1Len >> 8) & 0xff,
			app1Len & 0xff,
			...app1HeaderOnly,
			...trailingFakeIfd,
		]);
		expect(exifOrientation(jpeg)).toBe(1);

		const tiffPayload = new Uint8Array([
			0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00,
			0x06, 0x00, 0x00, 0x00,
		]);
		const webp = new Uint8Array(12 + 8 + 4 + 2 + tiffPayload.length);
		webp.set([0x52, 0x49, 0x46, 0x46, webp.length - 8, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
		webp.set([0x45, 0x58, 0x49, 0x46, 4, 0, 0, 0], 12);
		webp.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 20);
		webp.set(tiffPayload, 26);
		expect(exifOrientation(webp)).toBe(1);
	});
});
