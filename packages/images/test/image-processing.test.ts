import { PhotonImage } from "@silvia-odwyer/photon/photon_rs.js";
import { expect, it } from "vitest";
import {
	detectSupportedImageMimeType,
	detectSupportedImageMimeTypeOf,
	fromBase64,
	imageDimensions,
} from "../src/index.ts";
import { fitImage, fitImages } from "../src/fit.ts";
import { createNodePhotonImages } from "../src/node.ts";

it("recognizes split file signatures and animation markers with short range reads", async () => {
	const png = fromBase64(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==",
	);
	const animated = png.slice();
	animated.set(new TextEncoder().encode("acTL"), 37);
	for (const bytes of [png, animated, new TextEncoder().encode("GIF89a"), new TextEncoder().encode("RIFF0000WEBP")]) {
		const type = await detectSupportedImageMimeTypeOf({
			size: bytes.length,
			async read(at, length) {
				return bytes.subarray(at, at + Math.min(length, 3));
			},
		});
		expect(type).toEqual(detectSupportedImageMimeType(bytes));
	}
});

it("normalizes image orientation before scaling and enforces the encoded byte budget", async () => {
	const images = await createNodePhotonImages({ worker: false });
	const original = new PhotonImage(new Uint8Array(4 * 8 * 4).fill(128), 8, 4);
	const jpeg = original.get_bytes_jpeg(90);
	original.free();
	const limits = { maxWidth: 4, maxHeight: 4, maxBytes: 2000 };
	for (const direction of [2, 3, 4, 5, 6, 7, 8]) {
		const app1 = [
			255,
			225,
			0,
			34,
			69,
			120,
			105,
			102,
			0,
			0,
			73,
			73,
			42,
			0,
			8,
			0,
			0,
			0,
			1,
			0,
			18,
			1,
			3,
			0,
			1,
			0,
			0,
			0,
			direction,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
		];
		const bytes = new Uint8Array([...jpeg.slice(0, 2), ...app1, ...jpeg.slice(2)]);
		const prepared = await images.prepare(bytes, "image/jpeg", limits);
		if (!prepared) throw new Error("No image returned");
		const expected = direction >= 5 ? { width: 2, height: 4 } : { width: 4, height: 2 };
		expect(prepared.resized?.to).toEqual(expected);
		expect(imageDimensions(fromBase64(prepared.data), prepared.mimeType)).toEqual(expected);
		expect(prepared.data.length).toBeLessThanOrEqual(limits.maxBytes);
	}
	expect(await images.prepare(jpeg, "image/jpeg", { ...limits, maxBytes: 1 })).toBeUndefined();
});

it("decodes WebP canvas dimensions for lossy and extended headers with nonzero byte offsets", () => {
	const bytes = new Uint8Array(40).subarray(10);
	bytes.set(new TextEncoder().encode("RIFF0000WEBPVP8 "));
	bytes.set([14, 128, 16, 64], 26);
	expect(imageDimensions(bytes, "image/webp")).toEqual({ width: 14, height: 16 });
	bytes.set(new TextEncoder().encode("VP8X"), 12);
	bytes.set([255, 0, 1, 127, 1, 0], 24);
	expect(imageDimensions(bytes, "image/webp")).toEqual({ width: 65792, height: 384 });
	expect(imageDimensions(bytes.slice(0, 29), "image/webp")).toBeUndefined();
});

it("distinguishes core and extended BMP headers from impossible layouts", () => {
	for (const header of [12, 40, 124]) {
		const bytes = Buffer.alloc(14 + header + 4);
		bytes.write("BM");
		bytes.writeUInt32LE(bytes.length, 2);
		bytes.writeUInt32LE(14 + header, 10);
		bytes.writeUInt32LE(header, 14);
		const planes = header === 12 ? 22 : 26;
		bytes.writeUInt16LE(1, planes);
		bytes.writeUInt16LE(24, planes + 2);
		expect(detectSupportedImageMimeType(bytes)).toBe("image/bmp");
		bytes.writeUInt16LE(0, planes);
		expect(detectSupportedImageMimeType(bytes)).toBeUndefined();
		bytes.writeUInt16LE(1, planes);
		bytes.writeUInt32LE(14, 10);
		expect(detectSupportedImageMimeType(bytes)).toBeUndefined();
	}
});

it("handles padded JPEG markers and truncated image headers", () => {
	const bytes = Uint8Array.of(255, 216, 255, 255, 192, 0, 7, 8, 0, 4, 0, 7);
	expect(imageDimensions(bytes, "image/jpeg")).toEqual({ width: 7, height: 4 });
	expect(imageDimensions(bytes.slice(0, 2), "image/jpeg")).toBeUndefined();
	expect(imageDimensions(Buffer.from("RIFF1234WEBP????"), "image/webp")).toBeUndefined();
	expect(imageDimensions(bytes, "image/unknown")).toBeUndefined();
});

it("resizes mixed image blocks and accepts new work after the image worker idles", async () => {
	const original = new PhotonImage(new Uint8Array(8 * 4 * 4).fill(128), 8, 4);
	const data = Buffer.from(original.get_bytes()).toString("base64");
	original.free();
	const processor = await createNodePhotonImages({ idleMs: 5 });
	const limits = { maxWidth: 4, maxHeight: 4, maxBytes: 2000 };
	const text = { type: "text", text: "Cover" } as const;
	const image = { type: "image", data, mimeType: "image/png" } as const;
	const resize = () => fitImages([text, image], limits, processor);
	const resized = await resize();
	if (resized.kind !== "fitted") throw new Error("Image did not fit");
	const [caption, block] = resized.content;
	expect(caption).toEqual(text);
	if (block?.type !== "image") throw new Error("Missing image");
	expect(imageDimensions(fromBase64(block.data), block.mimeType)).toEqual({ width: 4, height: 2 });
	expect(resized.notes.join(" ")).toContain("4");
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(await resize()).toEqual(resized);
});

it("preserves useful reasons when a custom image processor rejects a block", async () => {
	for (const [error, detail] of [
		["unsupported", "unsupported"],
		[{ code: 413 }, '{"code":413}'],
		[123n, "123"],
	] as const) {
		const processor = { prepare: async () => Promise.reject(error) };
		const result = await fitImage(
			new Uint8Array(),
			"image/png",
			{ maxWidth: 1, maxHeight: 1, maxBytes: 1 },
			processor,
		);
		expect(result).toMatchObject({ kind: "omitted", note: expect.stringContaining(detail) });
	}
});
