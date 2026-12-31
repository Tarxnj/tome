import type { Api, Model } from "@tome/ai/types";

export type ImageLimits = {
	readonly maxWidth: number;
	readonly maxHeight: number;
	readonly maxBytes: number;
	readonly jpegQuality?: number;
};
export const DEFAULT_IMAGE_LIMITS: ImageLimits = { maxWidth: 2000, maxHeight: 2000, maxBytes: 4.5 * 1024 * 1024 };
export function imageLimits(model: Model<Api> | undefined): ImageLimits {
	const selected = model?.inputLimits?.images?.resize;
	return {
		maxWidth: selected?.maxWidth ?? DEFAULT_IMAGE_LIMITS.maxWidth,
		maxHeight: selected?.maxHeight ?? DEFAULT_IMAGE_LIMITS.maxHeight,
		maxBytes: selected?.maxBytes ?? DEFAULT_IMAGE_LIMITS.maxBytes,
		...(selected?.jpegQuality !== undefined && { jpegQuality: selected.jpegQuality }),
	};
}
export type PreparedImage = {
	readonly data: string;
	readonly mimeType: string;
	readonly resized?: {
		readonly from: { readonly width: number; readonly height: number };
		readonly to: { readonly width: number; readonly height: number };
	};
	readonly convertedFrom?: string;
};
export type ImageProcessor = {
	prepare(
		bytes: Uint8Array,
		mimeType: string,
		limits: ImageLimits,
		signal?: AbortSignal,
	): Promise<PreparedImage | undefined>;
};
function coordinateScale(original: number, preview: number): string {
	const ratio = original / preview;
	const brief = ratio.toFixed(2);
	return Math.round(Number(brief) * preview) === original ? brief : String(ratio);
}
export function preparedNotes(image: PreparedImage): string[] {
	const notes: string[] = [];
	if (image.convertedFrom !== undefined) notes.push(`Converted from ${image.convertedFrom} to ${image.mimeType}.`);
	if (image.resized !== undefined) {
		const { from, to } = image.resized;
		const scaleX = coordinateScale(from.width, to.width);
		const scaleY = coordinateScale(from.height, to.height);
		const mapping =
			scaleX === scaleY ? `multiply both coordinates by ${scaleX}` : `use (x * ${scaleX}, y * ${scaleY})`;
		notes.push(
			`Resized from ${from.width}x${from.height} to ${to.width}x${to.height}. To map (x, y) back to the original, ${mapping}.`,
		);
	}
	return notes;
}
export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export const base64Length = (size: number): number => Math.ceil(size / 3) * 4;
export function toBase64(bytes: Uint8Array): string {
	const chunks: string[] = [];
	for (let offset = 0; offset < bytes.length; offset += 8192)
		chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
	return btoa(chunks.join(""));
}
export function fromBase64(data: string): Uint8Array {
	const binary = atob(data);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
	return bytes;
}
