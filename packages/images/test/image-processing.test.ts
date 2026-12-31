import { PhotonImage } from "@silvia-odwyer/photon/photon_rs.js";
import { fauxProvider } from "@tome/ai";
import { expect, it, vi } from "vitest";
import {
	detectSupportedImageMimeType,
	detectSupportedImageMimeTypeOf,
	fromBase64,
	imageDimensions,
	imageLimits,
} from "../src/index.ts";
import { fitImage, fitImages } from "../src/fit.ts";
import { createNodePhotonImages } from "../src/node.ts";

it("recognizes split file signatures and animation markers with short range reads", async () => {
	const png = fromBase64(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==",
	);
	const animated = png.slice();
	animated.set(new TextEncoder().encode("acTL"), 37);
	for (const bytes of [
		new Uint8Array(),
		png,
		animated,
		new TextEncoder().encode("GIF89a"),
		new TextEncoder().encode("RIFF0000WEBP"),
	]) {
		const type = await detectSupportedImageMimeTypeOf({
			size: bytes.length,
			async read(at, length) {
				if (at + length > bytes.length) throw new RangeError("Read past the advertised image size");
				return bytes.subarray(at, at + Math.min(length, 3));
			},
		});
		expect(type).toEqual(detectSupportedImageMimeType(bytes));
	}
});

it("normalizes image orientation before scaling and enforces the encoded byte budget", async () => {
	const images = await createNodePhotonImages({ worker: false });
	const red = [255, 0, 0, 255];
	const green = [0, 255, 0, 255];
	const blue = [0, 0, 255, 255];
	const white = [255, 255, 255, 255];
	const top = [red, red, red, red, green, green, green, green];
	const bottom = [blue, blue, blue, blue, white, white, white, white];
	const original = new PhotonImage(new Uint8Array([top, top, bottom, bottom].flat(2)), 8, 4);
	const jpeg = original.get_bytes_jpeg(90);
	original.free();
	const limits = { maxWidth: 4, maxHeight: 4, maxBytes: 2000 };
	for (const [direction, corners] of [
		[1, [red, green, blue, white]],
		[2, [green, red, white, blue]],
		[3, [white, blue, green, red]],
		[4, [blue, white, red, green]],
		[5, [red, blue, green, white]],
		[6, [blue, red, white, green]],
		[7, [white, green, blue, red]],
		[8, [green, white, red, blue]],
	] as const) {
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
		const decoded = PhotonImage.new_from_byteslice(fromBase64(prepared.data));
		const pixels = decoded.get_raw_pixels();
		decoded.free();
		const stride = expected.width * 4;
		const offsets = [0, stride - 4, pixels.length - stride, pixels.length - 4];
		// JPEG compression shifts channel values. Compare the nearest corner colors in row order.
		const colors = offsets.map((offset) =>
			Array.from(pixels.subarray(offset, offset + 4), (value) => (value < 128 ? 0 : 255)),
		);
		expect(colors, `EXIF orientation ${direction}`).toEqual(corners);
	}
	expect(await images.prepare(jpeg, "image/jpeg", { ...limits, maxBytes: 1 })).toBeUndefined();
});

it("uses the model's JPEG quality when it must resize a photograph", async () => {
	const processor = await createNodePhotonImages({ worker: false });
	const image = new PhotonImage(
		Uint8Array.from({ length: 64 * 48 * 4 }, (_, index) => (index * 29) % 251),
		64,
		48,
	);
	const photo = image.get_bytes_jpeg(95);
	image.free();
	const fit = (jpegQuality: number) => {
		const model = fauxProvider({
			models: [{ id: "fixture", inputLimits: { images: { resize: { maxWidth: 32, jpegQuality } } } }],
		}).getModel();
		return processor.prepare(photo, "image/jpeg", imageLimits(model));
	};
	const low = await fit(25);
	const high = await fit(95);
	expect(low).toMatchObject({ mimeType: "image/jpeg", resized: { to: { width: 32 } } });
	expect(high).toMatchObject({ mimeType: "image/jpeg", resized: { to: { width: 32 } } });
	expect(low?.data.length).toBeLessThan(high?.data.length ?? 0);
	for (const jpegQuality of [0, 2.5, 101])
		expect(await processor.prepare(photo, "image/jpeg", { ...imageLimits(undefined), jpegQuality })).toBeUndefined();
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
		if (header === 12) {
			bytes.writeUInt16LE(4, 18);
			bytes.writeUInt16LE(2, 20);
		} else {
			bytes.writeInt32LE(4, 18);
			bytes.writeInt32LE(-2, 22);
		}
		expect(detectSupportedImageMimeType(bytes)).toBe("image/bmp");
		expect(imageDimensions(bytes, "image/bmp")).toEqual({ width: 4, height: 2 });
		expect(imageDimensions(bytes.subarray(0, planes - 1), "image/bmp")).toBeUndefined();
		bytes.writeUInt16LE(0, 18);
		expect(imageDimensions(bytes, "image/bmp")).toBeUndefined();
		bytes.writeUInt16LE(4, 18);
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

it("keeps the rest of a model request when an image processor rejects with an unreadable error", async () => {
	const image = { type: "image", data: "AA==", mimeType: "image/png" } as const;
	const caption = { type: "text", text: "Cover" } as const;
	const limits = { maxWidth: 1, maxHeight: 1, maxBytes: 4 };
	const failure = Object.defineProperty(new Error(), "message", {
		get() {
			throw new Error("closed");
		},
	});
	const processor = { prepare: async () => Promise.reject(failure) };
	expect(await fitImages([image, caption], limits, processor)).toEqual({
		kind: "fitted",
		content: [caption],
		notes: ["An image (image/png) cannot be prepared for the model and was left out."],
	});
});

it("reports format conversion independently from resizing and rejects zero-sized decodes", async () => {
	const processor = await createNodePhotonImages({ worker: false });
	const source = new PhotonImage(new Uint8Array(8).fill(255), 1, 2);
	const bytes = source.get_bytes();
	source.free();
	const limits = { maxWidth: 8, maxHeight: 8, maxBytes: 5000 };
	const converted = await processor.prepare(bytes, "image/gif", limits);
	expect(converted).toMatchObject({ mimeType: "image/png", convertedFrom: "image/gif" });
	expect(converted).not.toHaveProperty("resized");
	expect((await processor.prepare(bytes, "image/png", { ...limits, maxHeight: 1 }))?.resized).toEqual({
		from: { width: 1, height: 2 },
		to: { width: 1, height: 1 },
	});
	const width = vi.spyOn(PhotonImage.prototype, "get_width").mockReturnValue(0);
	try {
		expect(await processor.prepare(bytes, "image/gif", limits)).toBeUndefined();
	} finally {
		width.mockRestore();
	}
});

it("stops a batch between images and never reports cancellation as an unreadable file", async () => {
	const controller = new AbortController();
	const image = { type: "image" as const, mimeType: "image/png", data: "YQ==" };
	const processor = {
		prepare: vi.fn(async () => {
			controller.abort();
			return undefined;
		}),
	};
	const limits = imageLimits(undefined);
	await expect(fitImages([image, image], limits, processor, controller.signal)).rejects.toBe(controller.signal.reason);
	expect(processor.prepare).toHaveBeenCalledOnce();
	await expect(fitImages([], limits, processor, controller.signal)).rejects.toBe(controller.signal.reason);
	const inline = await createNodePhotonImages({ worker: false });
	await expect(inline.prepare(new Uint8Array(), image.mimeType, limits, controller.signal)).rejects.toBe(
		controller.signal.reason,
	);
	await expect(fitImage(new Uint8Array(), image.mimeType, limits, processor, controller.signal)).rejects.toBe(
		controller.signal.reason,
	);
	expect(processor.prepare).toHaveBeenCalledOnce();
});

it("reopens the Node decoder after cancelling an in-flight request", async () => {
	const processor = await createNodePhotonImages({ idleMs: 1 });
	const image = fromBase64(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==",
	);
	const controller = new AbortController();
	const limits = imageLimits(undefined);
	const interrupted = processor.prepare(image, "image/png", limits, controller.signal);
	controller.abort();
	await expect(interrupted).rejects.toBe(controller.signal.reason);
	await expect(processor.prepare(image, "image/png", limits)).resolves.toMatchObject({ mimeType: "image/png" });
});
