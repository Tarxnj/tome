import { defineTool, type ToolDiagnostic, type ToolExecutionApi, type ToolExecutionResult } from "@tome/agent";
import type { Context } from "@tome/core/context";
import {
	characterEnd,
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_LINES,
	formatSize,
	truncateHeadOf,
	utf8ByteLength,
	type TruncationResult,
} from "@tome/core/output";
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
import { requireEnv } from "./require-environment.ts";
import { resolveReadToolPath } from "./tool-paths.ts";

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
export type ReadToolOptions = { readonly images?: ImageProcessor };
const integer = (value: number): number => (Number.isNaN(value) ? 0 : Math.trunc(value));

async function prefix(
	reader: BinaryReader,
	start: number,
	end: number,
	skipBom: boolean,
	context: Context,
): Promise<string> {
	const decoder = rangeDecoder();
	let text = "";
	let lines = 0;
	for (let cursor = skipBom && start === 0 ? 3 : start; cursor < end; ) {
		const bytes = getOrThrow(await reader.read(cursor, Math.min(65536, end - cursor), context));
		if (!bytes.length) break;
		cursor += bytes.length;
		const chunk = decoder.decode(bytes, { stream: true });
		text += chunk;
		lines += chunk.split("\n").length - 1;
		if (lines >= DEFAULT_MAX_LINES || utf8ByteLength(text) > DEFAULT_MAX_BYTES + 1) return text;
	}
	return text + decoder.decode();
}

async function readText(
	reader: BinaryReader,
	fileSize: number,
	{ path, offset, limit }: ReadToolInput,
	context: Context,
): Promise<ReadResult> {
	const start = offset ? Math.max(0, offset - 1) : 0;
	const sliceStart = integer(start);
	const scanStart = Number.isSafeInteger(sliceStart) ? sliceStart : 0;
	const requestedEnd = limit === undefined ? undefined : Math.max(scanStart + 1, integer(start + limit));
	const scanEnd = requestedEnd !== undefined && Number.isSafeInteger(requestedEnd) ? requestedEnd : undefined;
	const scanTo = async (endLine?: number) =>
		getOrThrow(
			await reader.scanLines({ startLine: scanStart, ...(endLine === undefined ? {} : { endLine }) }, context),
		);
	let scan = await scanTo(scanEnd);
	let totalNewlines = scan.newlines;
	let scannedSize: number;
	if (scanEnd === undefined || scan.newlines < scanEnd) {
		scannedSize = scan.end;
	} else {
		const info = getOrThrow(await reader.info(context));
		if (info.size === fileSize) {
			scannedSize = fileSize;
		} else {
			const full = await scanTo();
			totalNewlines = full.newlines;
			scannedSize = full.end;
		}
	}
	const lastByte = scannedSize > 0 ? getOrThrow(await reader.read(scannedSize - 1, 1, context))[0] : undefined;
	const count = scannedSize === 0 ? 0 : lastByte === 10 ? totalNewlines : totalNewlines + 1;
	if (scannedSize === 0 ? start > 0 : start >= count)
		throw new Error(`Offset ${offset} is beyond end of file (${count} lines total)`);
	let userLimit: number | undefined;
	let selected = Math.max(0, count - sliceStart);
	if (limit !== undefined) {
		const end = Math.min(start + limit, count);
		userLimit = end - start;
		const relative = integer(end);
		const sliceEnd = relative < 0 ? Math.max(count + relative, 0) : relative;
		selected = Math.max(0, sliceEnd - sliceStart);
		if (selected > 0 && relative < 0) scan = await scanTo(sliceEnd);
	}
	const empty = selected === 0;
	const totals = {
		lines: empty || scan.selectedBytes === 0 ? 0 : selected,
		bytes: empty ? 0 : scan.selectedBytes,
	};
	const skipBom = startsWithBom(getOrThrow(await reader.read(0, 3, context)));
	const head = empty ? "" : await prefix(reader, scan.start, scan.end, skipBom, context);
	const { content, ...truncation } = truncateHeadOf(head, totals);
	const diagnostics: ToolDiagnostic[] = [];
	let text = content;
	let details: ReadToolDetails | undefined;
	const displayStart = start + 1;
	if (truncation.firstLineExceedsLimit) {
		const integral = Number.isInteger(start);
		const first = new TextEncoder().encode(integral ? (head.split("\n")[0] ?? "") : "");
		const end = characterEnd(first, DEFAULT_MAX_BYTES);
		text = new TextDecoder().decode(first.subarray(0, end));
		details = { truncation: { ...truncation, outputBytes: end, outputLines: 1 } };
		diagnostics.push({
			severity: "warn",
			code: "truncated",
			message: `Line ${displayStart} is ${formatSize(integral ? scan.firstLineBytes : 0)}, exceeds the ${formatSize(DEFAULT_MAX_BYTES)} limit; showing its first ${formatSize(end)}. Use bash: sed -n '${displayStart}p' ${path} | tail -c +${end + 1}`,
		});
	} else if (truncation.truncated) {
		const last = displayStart + truncation.outputLines - 1;
		details = { truncation };
		diagnostics.push({
			severity: "info",
			code: "truncated",
			message: `Showing lines ${displayStart}-${last} of ${count}${truncation.truncatedBy === "lines" ? "" : ` (${formatSize(DEFAULT_MAX_BYTES)} limit)`}. Use offset=${last + 1} to continue.`,
		});
	} else if (userLimit !== undefined && sliceStart + selected < count) {
		const nextOffset = sliceStart + selected;
		diagnostics.push({
			severity: "info",
			message: `${count - nextOffset} more lines in file. Use offset=${nextOffset + 1} to continue.`,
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
	const formats = options.images === undefined ? "jpg, png, gif, webp" : "jpg, png, gif, webp, bmp";
	return defineTool<typeof parameters, ReadToolDetails, never, typeof structuredResult>({
		name: "read",
		description: `Inspect text or attach an image (${formats}). Each text page holds up to ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024} KiB, whichever comes first. Set offset and limit to select lines. Continue at the next offset when more remains.`,
		parameters,
		structuredOutputSchema: structuredResult,
		async execute(args, api, context) {
			const requestedPath = args.path;
			const env = requireEnv(api);
			const path = await resolveReadToolPath(env, requestedPath, context);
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
							? await readText(reader, before.size, args, context)
							: await readImage(reader, before, requestedPath, mimeType, options.images, api, context);
					const after = getOrThrow(await reader.info(context));
					const isStableOrAppendedTextRead =
						(before.size === after.size && before.mtimeMs === after.mtimeMs) ||
						(mimeType === undefined && after.size > before.size);
					if (isStableOrAppendedTextRead) return result;
					if (attempt === 1) throw new Error(`${requestedPath} changed while it was read`);
				}
			} finally {
				await reader.close(context);
			}
		},
	});
}
