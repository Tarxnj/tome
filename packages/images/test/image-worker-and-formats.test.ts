import { once } from "node:events";
import { MessageChannel } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import {
	DEFAULT_IMAGE_LIMITS,
	createPhotonImages,
	detectSupportedImageMimeType,
	exifOrientation,
	fitImage,
	fitImages,
	fromBase64,
	imageDimensions,
	imageLimits,
	preparedNotes,
	toBase64,
	type ImageProcessor,
} from "../src/index.ts";
import { createNodePhotonImages } from "../src/node.ts";

const ONE_BY_ONE_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==";
const TWENTY_BY_TEN_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAABQAAAAKCAYAAAC0VX7mAAAAYklEQVR4Ae3AA6AkWZbG8f937o3IzKdyS2Oubdu2bdu2bdu2bWmMnpZKr54yMyLu+Xa3anqmhztr1a/+8R//8R/zH4fKfywq/7Go/Mei8h+Lyn8sKv+xqPzHovIfi8p/LP4RJMwDSRuv2mIAAAAASUVORK5CYII=";
const ONE_BY_ONE_PNG_BYTES = fromBase64(ONE_BY_ONE_PNG_BASE64);
const TWENTY_BY_TEN_PNG_BYTES = fromBase64(TWENTY_BY_TEN_PNG_BASE64);

describe("@tome/images", () => {
	it("keeps separate coordinate scales when rounding would hide a one-pixel difference", () => {
		const [note] = preparedNotes({
			data: ONE_BY_ONE_PNG_BASE64,
			mimeType: "image/png",
			resized: { from: { width: 2001, height: 2000 }, to: { width: 2000, height: 2000 } },
		});
		expect(note).toContain("x * 1.0005");
		expect(note).toContain("y * 1.00");
	});

	it("falls back when workers cannot start and can retry a failed inline startup", async () => {
		const readFile = vi
			.fn()
			.mockRejectedValueOnce(new Error("module unavailable"))
			.mockResolvedValue(
				readFileSync(createRequire(import.meta.url).resolve("@silvia-odwyer/photon/photon_rs_bg.wasm")),
			);
		vi.resetModules();
		vi.doMock("node:worker_threads", () => ({
			Worker: class {
				constructor() {
					throw new Error("workers disabled");
				}
			},
		}));
		vi.doMock("node:fs/promises", () => ({ readFile }));
		try {
			const processor = await (await import("../src/node.ts")).createNodePhotonImages();
			const request = () => processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", DEFAULT_IMAGE_LIMITS);
			await expect(request()).rejects.toThrow("module unavailable");
			expect((await request())?.mimeType).toBe("image/png");
			expect((await request())?.data).toBe(ONE_BY_ONE_PNG_BASE64);
			expect(readFile).toHaveBeenCalledTimes(2);
		} finally {
			vi.doUnmock("node:worker_threads");
			vi.doUnmock("node:fs/promises");
			vi.resetModules();
		}
	});
	it("prepares an image from an already compiled Photon module", async () => {
		const bytes = readFileSync(createRequire(import.meta.url).resolve("@silvia-odwyer/photon/photon_rs_bg.wasm"));
		const module = new WebAssembly.Module(bytes);
		const processor = createPhotonImages(module);
		const prepared = await processor.prepare(ONE_BY_ONE_PNG_BYTES, "image/png", DEFAULT_IMAGE_LIMITS);
		expect(prepared?.data).toBe(ONE_BY_ONE_PNG_BASE64);
		expect(prepared?.mimeType).toBe("image/png");
	});

	it("accepts a compiled WebAssembly binding through the Cloudflare entry point", async () => {
		const wasm = new WebAssembly.Module(
			readFileSync(createRequire(import.meta.url).resolve("@silvia-odwyer/photon/photon_rs_bg.wasm")),
		);
		vi.doMock("@silvia-odwyer/photon/photon_rs_bg.wasm", () => ({ default: wasm }));
		try {
			const { createCloudflarePhotonImages } = await import("../src/cloudflare.ts");
			const processor = createCloudflarePhotonImages();
			const image = await processor.prepare(TWENTY_BY_TEN_PNG_BYTES, "image/png", {
				...DEFAULT_IMAGE_LIMITS,
				maxWidth: 10,
			});
			expect(image?.resized?.to).toEqual({ width: 10, height: 5 });
		} finally {
			vi.doUnmock("@silvia-odwyer/photon/photon_rs_bg.wasm");
		}
	});

	it("keeps image replies paired with their request IDs after malformed input", async () => {
		const { port1, port2 } = new MessageChannel();
		vi.doMock("node:worker_threads", () => ({ parentPort: port1 }));
		try {
			await import("../src/node-worker.ts");
			expect(await once(port2, "message")).toEqual([{ kind: "ready" }]);
			const request = { mimeType: "image/png", limits: DEFAULT_IMAGE_LIMITS };
			port2.postMessage({ id: 10, bytes: ONE_BY_ONE_PNG_BYTES, mimeType: "image/png" });
			expect(await once(port2, "message")).toMatchObject([{ kind: "failed", id: 10, error: expect.any(String) }]);
			port2.postMessage({ ...request, id: 11, bytes: new Uint8Array(0) });
			port2.postMessage({ ...request, id: 12, bytes: ONE_BY_ONE_PNG_BYTES });
			expect(await once(port2, "message")).toEqual([{ kind: "prepared", id: 11, result: undefined }]);
			expect(await once(port2, "message")).toMatchObject([
				{ kind: "prepared", id: 12, result: { data: ONE_BY_ONE_PNG_BASE64 } },
			]);
		} finally {
			port1.close();
			port2.close();
			vi.doUnmock("node:worker_threads");
		}
	}, 5000);

	it("detects supported formats, reads dimensions, and defaults EXIF orientation to 1", () => {
		expect(detectSupportedImageMimeType(ONE_BY_ONE_PNG_BYTES)).toBe("image/png");
		expect(imageDimensions(ONE_BY_ONE_PNG_BYTES, "image/png")).toEqual({ width: 1, height: 1 });
		expect(exifOrientation(ONE_BY_ONE_PNG_BYTES)).toBe(1);

		const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x20, 0x00]);
		expect(detectSupportedImageMimeType(gif)).toBe("image/gif");
		expect(imageDimensions(gif, "image/gif")).toEqual({ width: 16, height: 32 });

		expect(detectSupportedImageMimeType(new Uint8Array([1, 2, 3, 4]))).toBeUndefined();
		expect(toBase64(ONE_BY_ONE_PNG_BYTES)).toBe(ONE_BY_ONE_PNG_BASE64);
		expect(imageLimits(undefined)).toEqual(DEFAULT_IMAGE_LIMITS);
	});

	it("fits images cleanly, formats notes, and omits invalid or failing images", async () => {
		const inlineProcessor = await createNodePhotonImages({ worker: false });
		const unchanged = await fitImages(
			[
				{ type: "text", text: "caption" },
				{ type: "image", data: ONE_BY_ONE_PNG_BASE64, mimeType: "image/png" },
			],
			DEFAULT_IMAGE_LIMITS,
			inlineProcessor,
		);
		expect(unchanged.kind).toBe("unchanged");

		const failingProcessor: ImageProcessor = {
			async prepare() {
				throw new Error("decode failed");
			},
		};
		const omitted = await fitImage(ONE_BY_ONE_PNG_BYTES, "image/png", DEFAULT_IMAGE_LIMITS, failingProcessor);
		expect(omitted.kind).toBe("omitted");
		if (omitted.kind === "omitted") {
			expect(omitted.note).toContain("decode failed");
		}

		const notes = preparedNotes({
			data: ONE_BY_ONE_PNG_BASE64,
			mimeType: "image/jpeg",
			convertedFrom: "image/bmp",
			resized: { from: { width: 4000, height: 2000 }, to: { width: 2000, height: 1000 } },
		});
		expect(notes).toHaveLength(2);
		expect(notes[0]).toContain("Converted from image/bmp to image/jpeg");
		expect(notes[1]).toContain("Resized from 4000x2000 to 2000x1000");

		const nonUniformNotes = preparedNotes({
			data: ONE_BY_ONE_PNG_BASE64,
			mimeType: "image/png",
			resized: { from: { width: 5, height: 2 }, to: { width: 3, height: 1 } },
		});
		expect(nonUniformNotes).toHaveLength(1);
		expect(nonUniformNotes[0]).toContain("Resized from 5x2 to 3x1");
		expect(nonUniformNotes[0]).toContain("x * 1.67");
		expect(nonUniformNotes[0]).toContain("y * 2.00");
		expect(nonUniformNotes[0]).toContain("(x, y)");

		const workerProcessor = await createNodePhotonImages({ worker: true, idleMs: 50 });
		const fitted = await fitImage(
			TWENTY_BY_TEN_PNG_BYTES,
			"image/png",
			{ maxWidth: 10, maxHeight: 10, maxBytes: DEFAULT_IMAGE_LIMITS.maxBytes },
			workerProcessor,
		);
		expect(fitted.kind).toBe("fitted");
		if (fitted.kind === "fitted") {
			expect(imageDimensions(fromBase64(fitted.image.data), fitted.image.mimeType)).toEqual({
				width: 10,
				height: 5,
			});
			expect(fitted.notes.join(" ")).toContain("Resized from 20x10 to 10x5");
		}
	});
});
