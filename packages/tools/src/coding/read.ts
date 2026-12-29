import { defineTool, type ToolDiagnostic, type ToolExecutionApi, type ToolExecutionResult } from "@tome/agent";
import type { Context } from "@tome/kit/context";
import { type TruncationOptions, formatSize, truncateHeadOf, type TruncationResult } from "@tome/kit/output";
import { type BinaryReader, type FileInfo, getOrThrow, rangeDecoder, startsWithBom } from "@tome/environments";
import {
	base64Length,
	detectSupportedImageMimeTypeOf,
	imageDimensions,
	imageLimits,
	INLINE_IMAGE_TYPES,
	preparedNotes,
	toBase64,
	type ImageLimits,
	type ImageProcessor,
} from "@tome/images";
import { type Static, Type } from "typebox";
import { previewSize, textLimits } from "./text-limits.ts";
import { requireEnv } from "./require-environment.ts";
import { resolveReadToolPath, type FileToolOptions } from "./tool-paths.ts";

const parameters = Type.Object({
	path: Type.String({ description: "File to inspect, relative to the workspace or absolute." }),
	offset: Type.Optional(Type.Number({ description: "First line to include, counting from 1." })),
	limit: Type.Optional(Type.Number({ description: "Stop after this many lines." })),
});
const structuredResult = Type.Union([
	Type.String(),
	Type.Object({ type: Type.Literal("image"), data: Type.String(), mimeType: Type.String() }),
]);
type ReadResult = ToolExecutionResult<ReadToolDetails, Static<typeof structuredResult>>;
export type ReadToolInput = Static<typeof parameters>;
export type ReadToolDetails = {
	truncation?: Omit<TruncationResult, "content">;
	/** The model used for this read, for UI display without changing later model requests. */
	imageUnsupportedByModel?: string;
};
export type ReadToolOptions = FileToolOptions & TruncationOptions & { readonly images?: ImageProcessor };
const integer = (value: number): number => (Number.isNaN(value) ? 0 : Math.trunc(value));

function sourceBytesShown(bytes: Uint8Array, text: string, outputBytes: number): number {
	if (!text.includes("\ufffd")) return outputBytes;
	// A partial UTF-8 sequence can also decode to U+FFFD. Find the longest prefix of the displayed length.
	const decoder = rangeDecoder();
	let low = text.length;
	let high = Math.min(bytes.length, outputBytes);
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		if (decoder.decode(bytes.subarray(0, middle)).length <= text.length) low = middle;
		else high = middle - 1;
	}
	return low;
}

async function readText(
	reader: BinaryReader,
	{ size: fileSize, path }: FileInfo,
	{ offset, limit }: ReadToolInput,
	limits: Required<TruncationOptions>,
	context: Context,
): Promise<ReadResult | Error> {
	const start = integer(offset ? Math.max(0, offset - 1) : 0);
	const scanStart = Number.isSafeInteger(start) ? start : 0;
	const requestedEnd = limit === undefined ? undefined : Math.max(scanStart + 1, integer(start + limit));
	const scanEnd = requestedEnd !== undefined && Number.isSafeInteger(requestedEnd) ? requestedEnd : undefined;
	const scanTo = async (endLine?: number) =>
		getOrThrow(
			await reader.scanLines({ startLine: scanStart, ...(endLine === undefined ? {} : { endLine }) }, context),
		);
	let scan = await scanTo(scanEnd);
	const scannedSize = scanEnd === undefined || scan.newlines < scanEnd ? scan.end : fileSize;
	const lastByte = scannedSize > 0 ? getOrThrow(await reader.read(scannedSize - 1, 1, context))[0] : undefined;
	const count = scannedSize === 0 ? 0 : lastByte === 10 ? scan.newlines : scan.newlines + 1;
	if (scannedSize === 0 ? start > 0 : start >= count)
		return new Error(`Offset ${offset} is beyond end of file (${count} ${count === 1 ? "line" : "lines"} total)`);
	let selected = Math.max(0, count - start);
	if (limit !== undefined) {
		const end = Math.min(start + limit, count);
		const relative = integer(end);
		const sliceEnd = relative < 0 ? Math.max(count + relative, 0) : relative;
		selected = Math.max(0, sliceEnd - start);
		if (selected > 0 && relative < 0) scan = await scanTo(sliceEnd);
	}
	const empty = selected === 0;
	const totals = {
		lines: empty || scan.selectedBytes === 0 ? 0 : selected,
		bytes: empty ? 0 : scan.selectedBytes,
	};
	// Allow for a three-byte BOM, three pending UTF-8 bytes and two bytes beyond the display limit.
	const length = Math.min(scan.end - scan.start, limits.maxBytes + 8);
	const prefix = empty ? new Uint8Array() : getOrThrow(await reader.read(scan.start, length, context));
	const bom = scan.start === 0 && startsWithBom(prefix) ? 3 : 0;
	const bytes = prefix.subarray(bom);
	const head = rangeDecoder().decode(bytes, { stream: length < scan.end - scan.start });
	const { content, ...truncation } = truncateHeadOf(head, totals, limits);
	const diagnostics: ToolDiagnostic[] = [];
	let text = content;
	let details: ReadToolDetails | undefined;
	const displayStart = start + 1;
	if (truncation.firstLineExceedsLimit) {
		const source = `'${path.replaceAll("'", "'\\''")}'`;
		const { read, written } = new TextEncoder().encodeInto(head, new Uint8Array(limits.maxBytes));
		text = head.slice(0, read);
		const end = sourceBytesShown(bytes, text, written);
		const lineBytes = scan.firstLineEnd - scan.start - bom;
		details = { truncation: { ...truncation, outputBytes: written, outputLines: 1 } };
		diagnostics.push({
			severity: "warn",
			code: "truncated",
			message: `Line ${displayStart} is ${lineBytes} bytes. Showing the first ${end} bytes within the ${formatSize(limits.maxBytes)} limit. Use bash: sed -n '${displayStart}p' < ${source} | tail -c +${end + bom + 1}`,
		});
	} else if (truncation.truncated) {
		const last = displayStart + truncation.outputLines - 1;
		details = { truncation };
		diagnostics.push({
			severity: "info",
			code: "truncated",
			message: `Showing lines ${displayStart}-${last} of ${count}${truncation.truncatedBy === "lines" ? "" : ` (${formatSize(limits.maxBytes)} limit)`}.${last < count ? ` Use offset=${last + 1} to continue.` : ""}`,
		});
	} else if (limit !== undefined && start + selected < count) {
		const nextOffset = start + selected;
		const remaining = count - nextOffset;
		diagnostics.push({
			severity: "info",
			message: `${remaining} more ${remaining === 1 ? "line" : "lines"} in file. Use offset=${nextOffset + 1} to continue.`,
		});
	}
	return {
		output: text === "" ? [] : [{ type: "text", text }],
		structuredOutput: text,
		...(details === undefined ? {} : { details }),
		diagnostics,
	};
}

async function readImage(
	reader: BinaryReader,
	info: FileInfo,
	path: string,
	mimeType: string,
	processor: ImageProcessor | undefined,
	api: ToolExecutionApi,
	context: Context,
): Promise<ReadResult> {
	const ref = (await api.agent(context)).model;
	const model = ref === undefined ? undefined : api.models.getModel(ref.provider, ref.modelId);
	const imageUnsupportedByModel = model !== undefined && !model.input.includes("image") ? model.id : undefined;
	const limits: ImageLimits = imageLimits(model);
	const reject = (message: string): ReadResult => ({
		output: [],
		isError: true,
		diagnostics: [{ severity: "error", code: "unsupported_image", message }],
	});
	const notes: string[] = [];
	let image: { data: string; mimeType: string };
	if (processor !== undefined) {
		const prepared = await processor.prepare(getOrThrow(await reader.read(0, info.size, context)), mimeType, limits);
		if (prepared === undefined)
			return reject(`${path} is an image (${mimeType}) that cannot be prepared for the model`);
		image = prepared;
		notes.push(...preparedNotes(prepared));
	} else {
		if (!INLINE_IMAGE_TYPES.has(mimeType))
			return reject(`${path} is an image (${mimeType}) that needs converting, and no image processor is configured`);
		if (base64Length(info.size) > limits.maxBytes)
			return reject(
				`${path} is an image (${mimeType}) of ${formatSize(info.size)}, too large to send, and no image processor is configured to shrink it`,
			);
		const bytes = getOrThrow(await reader.read(0, info.size, context));
		const dimensions = imageDimensions(bytes, mimeType);
		if (dimensions === undefined) return reject(`${path} is an image (${mimeType}) whose size cannot be read`);
		if (dimensions.width > limits.maxWidth || dimensions.height > limits.maxHeight)
			return reject(
				`${path} is an image (${mimeType}) of ${dimensions.width}x${dimensions.height}, larger than ${limits.maxWidth}x${limits.maxHeight}, and no image processor is configured to shrink it`,
			);
		image = { data: toBase64(bytes), mimeType };
	}
	const block = { type: "image" as const, data: image.data, mimeType: image.mimeType };
	return {
		output: [block],
		structuredOutput: block,
		...(imageUnsupportedByModel === undefined ? {} : { details: { imageUnsupportedByModel } }),
		diagnostics: [
			{ severity: "info", code: "image", message: [`Read image file [${image.mimeType}].`, ...notes].join(" ") },
		],
	};
}

export function createReadTool(options: ReadToolOptions = {}) {
	const limits = textLimits(options);
	const formats = options.images === undefined ? "jpg, png, gif, webp" : "jpg, png, gif, webp, bmp";
	return defineTool<typeof parameters, ReadToolDetails, never, typeof structuredResult>({
		name: "read",
		outputLimits: limits,
		description: `Inspect text or attach an image (${formats}). Each text page holds up to ${limits.maxLines} lines or ${previewSize(limits.maxBytes)}, whichever comes first. Set offset and limit to select lines. Continue at the next offset when more remains.`,
		parameters,
		structuredOutputSchema: structuredResult,
		async execute(args, api, context) {
			const requestedPath = args.path;
			const env = requireEnv(api);
			const path = await resolveReadToolPath(env, requestedPath, context, options);
			const reader = getOrThrow(await env.openBinaryReader(path, undefined, context));
			try {
				for (let attempt = 0; ; attempt++) {
					const before = getOrThrow(await reader.info(context));
					const mimeType = await detectSupportedImageMimeTypeOf({
						size: before.size,
						read: async (at, length) => getOrThrow(await reader.read(at, length, context)),
					});
					const result =
						mimeType === undefined
							? await readText(reader, before, args, limits, context)
							: await readImage(reader, before, requestedPath, mimeType, options.images, api, context);
					const after = getOrThrow(await reader.info(context));
					if (before.size === after.size && before.mtimeMs === after.mtimeMs) {
						if (result instanceof Error) throw result;
						return result;
					}
					if (attempt === 1) throw new Error(`${requestedPath} changed while it was read`);
				}
			} finally {
				await reader.close(context);
			}
		},
	});
}
