import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, type TruncationOptions } from "@tome/kit/output";

export function textLimits({ maxLines = DEFAULT_MAX_LINES, maxBytes = DEFAULT_MAX_BYTES }: TruncationOptions = {}) {
	if (!Number.isSafeInteger(maxLines) || maxLines < 1)
		throw new RangeError("maxLines must be a positive safe integer");
	if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
		throw new RangeError("maxBytes must be a positive safe integer");
	return { maxLines, maxBytes };
}

export function previewSize(bytes: number) {
	return bytes % 1024 === 0 ? `${bytes / 1024} KiB` : `${bytes} bytes`;
}
