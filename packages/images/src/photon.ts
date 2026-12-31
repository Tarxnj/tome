import { fliph, flipv, initSync, PhotonImage, resize, SamplingFilter } from "@silvia-odwyer/photon/photon_rs.js";
import {
	base64Length,
	INLINE_IMAGE_TYPES,
	type ImageLimits,
	type ImageProcessor,
	type PreparedImage,
	toBase64,
} from "./processor.ts";
import { exifOrientation } from "./exif.ts";
import { detectSupportedImageMimeType } from "./image-format.ts";

function transpose(image: PhotonImage, orientation: number): { pixels: Uint8Array; width: number; height: number } {
	const width = image.get_width();
	const height = image.get_height();
	const source = image.get_raw_pixels();
	const target = new Uint8Array(source.length);
	for (let index = 0; index < width * height; index++) {
		const x = index % width;
		const y = Math.floor(index / width);
		const outX = orientation === 5 || orientation === 8 ? y : height - y - 1;
		const outY = orientation === 5 || orientation === 6 ? x : width - x - 1;
		target.set(source.subarray(index * 4, index * 4 + 4), (outY * height + outX) * 4);
	}
	return { pixels: target, width: height, height: width };
}

function encode(
	image: PhotonImage,
	width: number,
	height: number,
	{ maxBytes, jpegQuality = 80 }: ImageLimits,
	jpegFirst: boolean,
): { data: string; mimeType: string } | undefined {
	const resized =
		width === image.get_width() && height === image.get_height()
			? image
			: resize(image, width, height, SamplingFilter.Lanczos3);
	try {
		const jpeg = [jpegQuality, ...[70, 55, 40].filter((quality) => quality < jpegQuality)];
		const encodings = jpegFirst ? [...jpeg, 0] : [0, ...jpeg];
		for (const quality of encodings) {
			const bytes = quality === 0 ? resized.get_bytes() : resized.get_bytes_jpeg(quality);
			if (base64Length(bytes.length) <= maxBytes)
				return { data: toBase64(bytes), mimeType: quality === 0 ? "image/png" : "image/jpeg" };
		}
		return undefined;
	} finally {
		if (resized !== image) resized.free();
	}
}

function prepare(bytes: Uint8Array, mimeType: string, limits: ImageLimits): PreparedImage | undefined {
	if (!(limits.maxWidth >= 1) || !(limits.maxHeight >= 1) || !(limits.maxBytes > 0)) return undefined;
	const { jpegQuality } = limits;
	if (jpegQuality !== undefined && (!Number.isInteger(jpegQuality) || jpegQuality < 1 || jpegQuality > 100))
		return undefined;
	let image: PhotonImage | undefined;
	try {
		const orientation = exifOrientation(bytes);
		image = PhotonImage.new_from_byteslice(bytes);
		if (
			orientation === 1 &&
			INLINE_IMAGE_TYPES.has(mimeType) &&
			detectSupportedImageMimeType(bytes) === mimeType &&
			image.get_width() <= limits.maxWidth &&
			image.get_height() <= limits.maxHeight &&
			base64Length(bytes.length) <= limits.maxBytes
		)
			return { data: toBase64(bytes), mimeType };
		if (orientation >= 5) {
			const upright = transpose(image, orientation);
			image.free();
			image = undefined;
			image = new PhotonImage(upright.pixels, upright.width, upright.height);
		} else {
			if (orientation === 2 || orientation === 3) fliph(image);
			if (orientation === 3 || orientation === 4) flipv(image);
		}
		const from = { width: image.get_width(), height: image.get_height() };
		if (!(from.width > 0) || !(from.height > 0)) return undefined;
		const maxWidth = Math.floor(limits.maxWidth);
		const maxHeight = Math.floor(limits.maxHeight);
		const scale = Math.min(1, maxWidth / from.width, maxHeight / from.height);
		let width = Math.max(1, Math.min(maxWidth, Math.round(from.width * scale)));
		let height = Math.max(1, Math.min(maxHeight, Math.round(from.height * scale)));
		for (;;) {
			const encoded = encode(image, width, height, limits, mimeType === "image/jpeg");
			if (encoded !== undefined)
				return {
					...encoded,
					...(encoded.mimeType === mimeType ? {} : { convertedFrom: mimeType }),
					...(width === from.width && height === from.height ? {} : { resized: { from, to: { width, height } } }),
				};
			if (width === 1 && height === 1) return undefined;
			width = Math.max(1, Math.floor(width * 0.75));
			height = Math.max(1, Math.floor(height * 0.75));
		}
	} catch {
		return undefined;
	} finally {
		image?.free();
	}
}

type CompiledWasmModule = typeof globalThis extends { WebAssembly: { Module: { prototype: infer Module } } }
	? Module
	: never;

export function createPhotonImages(
	wasm: ArrayBuffer | ArrayBufferView<ArrayBuffer> | CompiledWasmModule,
): ImageProcessor {
	initSync({ module: wasm });
	return {
		async prepare(bytes, mimeType, limits, signal) {
			signal?.throwIfAborted();
			return prepare(bytes, mimeType, limits);
		},
	};
}
