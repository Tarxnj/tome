import type { ImageContent, TextContent } from "@tome/ai/types";
import { detectSupportedImageMimeType } from "./image-format.ts";
import { fromBase64, preparedNotes, type ImageLimits, type ImageProcessor, type PreparedImage } from "./processor.ts";

export type FittedImage =
	| { readonly kind: "fitted"; readonly image: ImageContent; readonly notes: readonly string[] }
	| { readonly kind: "omitted"; readonly note: string };

export type FittedImages =
	| { readonly kind: "unchanged" }
	| {
			readonly kind: "fitted";
			readonly content: (TextContent | ImageContent)[];
			readonly notes: readonly string[];
	  };

function formatFailure(error: unknown): string | undefined {
	try {
		if (error instanceof Error) return error.message;
		if (typeof error === "string") return error;
		return JSON.stringify(error);
	} catch {
		try {
			return String(error);
		} catch {
			return undefined;
		}
	}
}

function omittedImage(mimeType: string, failure?: string): FittedImage {
	const detail = failure === undefined ? "" : `: ${failure}`;
	return {
		kind: "omitted",
		note: `An image (${mimeType}) cannot be prepared for the model and was left out${detail}.`,
	};
}

export async function fitImage(
	bytes: Uint8Array,
	mimeType: string,
	limits: ImageLimits,
	processor: ImageProcessor,
	signal?: AbortSignal,
): Promise<FittedImage> {
	signal?.throwIfAborted();
	let effectiveMime = mimeType;
	let prepared: PreparedImage | undefined;
	try {
		effectiveMime = detectSupportedImageMimeType(bytes) ?? mimeType;
		prepared = await processor.prepare(bytes, effectiveMime, limits, signal);
	} catch (failure) {
		signal?.throwIfAborted();
		return omittedImage(effectiveMime, formatFailure(failure));
	}
	signal?.throwIfAborted();
	if (prepared === undefined) return omittedImage(effectiveMime);
	return {
		kind: "fitted",
		image: { type: "image", data: prepared.data, mimeType: prepared.mimeType },
		notes: preparedNotes(prepared),
	};
}

async function fitBlock(
	image: ImageContent,
	limits: ImageLimits,
	processor: ImageProcessor,
	signal?: AbortSignal,
): Promise<FittedImage> {
	let decoded: Uint8Array;
	try {
		decoded = fromBase64(image.data);
	} catch (failure) {
		return omittedImage(image.mimeType, formatFailure(failure));
	}
	return fitImage(decoded, image.mimeType, limits, processor, signal);
}

export async function fitImages(
	content: readonly (TextContent | ImageContent)[],
	limits: ImageLimits,
	processor: ImageProcessor,
	signal?: AbortSignal,
): Promise<FittedImages> {
	signal?.throwIfAborted();
	const output: (TextContent | ImageContent)[] = [];
	const notes: string[] = [];
	let changed = false;
	for (const block of content) {
		if (block.type === "text") {
			output.push(block);
			continue;
		}
		const result = await fitBlock(block, limits, processor, signal);
		signal?.throwIfAborted();
		switch (result.kind) {
			case "omitted":
				changed = true;
				notes.push(result.note);
				break;
			case "fitted":
				if (result.image.data === block.data && result.image.mimeType === block.mimeType) {
					output.push(block);
				} else {
					output.push(result.image);
					notes.push(...result.notes);
					changed = true;
				}
				break;
		}
	}
	return changed ? { kind: "fitted", content: output, notes } : { kind: "unchanged" };
}
