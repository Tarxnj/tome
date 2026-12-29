import { Buffer } from "node:buffer";
import { imageMetadata } from "./terminal-image.ts";
import { columns, plain, wrapTerminal } from "./terminal-text.ts";
import { markdownRows, parseMarkdown, terminalMarkdown, type TerminalMarkdown } from "./terminal-markdown.ts";
export { terminalMarkdown, type TerminalMarkdown };

export interface TerminalCapabilities {
	readonly color: boolean;
	readonly images: "none" | "kitty" | "iterm2";
	/** Opt in to clickable web and email links on capable terminals. */
	readonly links?: "osc8";
}
export interface TerminalImage {
	readonly kind: "image";
	/** Base64 PNG, JPEG, static GIF or static WebP bytes, with no data URL prefix. */
	readonly data: string;
	/** Optional base64 PNG rendition for Kitty when the source is in a different format. */
	readonly pngFallback?: string;
	readonly alt: string;
	readonly columns?: number;
	readonly rows?: number;
}
export type TerminalContent = readonly (string | TerminalMarkdown | TerminalImage)[];

export interface ContentRow {
	readonly text: string;
	readonly styled: string;
	readonly image?: {
		readonly value: TerminalImage;
		readonly protocol: "kitty" | "iterm2";
		readonly part: number;
		readonly height: number;
		readonly width: number;
	};
}
const imageLimit = 1024 * 1024;
function bytesFrom(data: string) {
	if (
		typeof data !== "string" ||
		data.length > 4 * Math.ceil(imageLimit / 3) ||
		data.length % 4 !== 0 ||
		!/^[A-Za-z0-9+/]+={0,2}$/.test(data)
	)
		throw new TypeError("Expected a bounded base64 PNG, JPEG, GIF or WebP image.");
	const bytes = Buffer.from(data, "base64");
	if (bytes.length > imageLimit || bytes.toString("base64") !== data)
		throw new TypeError("Expected a bounded base64 PNG, JPEG, GIF or WebP image.");
	return bytes;
}

function imageBytes(value: TerminalImage, protocol: TerminalCapabilities["images"] = "none") {
	for (const size of [value.columns, value.rows])
		if (size !== undefined && (!Number.isSafeInteger(size) || size < 1 || size > 256))
			throw new RangeError("Invalid terminal image size.");
	if (typeof value.alt !== "string" || value.alt.length > 4096) throw new TypeError("Expected an image description.");
	const data = bytesFrom(value.data);
	const size = imageMetadata(data);
	if (!size) throw new TypeError("Expected a PNG, JPEG, static GIF or static WebP image.");
	if (value.pngFallback !== undefined) {
		const fallback = bytesFrom(value.pngFallback);
		if (data.length + fallback.length > imageLimit) throw new RangeError("Terminal image is too large.");
		const alternate = imageMetadata(fallback);
		if (size.png || !alternate?.png) throw new TypeError("Expected a PNG rendition for a non-PNG image.");
		if (protocol === "kitty")
			return { ...alternate, protocol, image: { ...value, data: value.pngFallback } } as const;
	}
	if (protocol === "iterm2" || (protocol === "kitty" && size.png)) return { ...size, protocol, image: value } as const;
	return undefined;
}

/** Embed a bounded image. The host can provide a PNG alternative for Kitty without a decoder in the terminal. */
export function terminalImage(options: {
	data: Uint8Array;
	pngFallback?: Uint8Array;
	alt: string;
	columns?: number;
	rows?: number;
}): TerminalImage {
	if (options.data.byteLength + (options.pngFallback?.byteLength ?? 0) > imageLimit)
		throw new RangeError("Terminal image is too large.");
	const value: TerminalImage = {
		kind: "image",
		data: Buffer.from(options.data).toString("base64"),
		...(options.pngFallback && { pngFallback: Buffer.from(options.pngFallback).toString("base64") }),
		alt: plain(options.alt).trim(),
		...(options.columns !== undefined && { columns: options.columns }),
		...(options.rows !== undefined && { rows: options.rows }),
	};
	imageBytes(value);
	return Object.freeze(value);
}

/** Validate JSON content returned by an extension before treating it as terminal elements. */
export function parseTerminalContent(value: unknown): TerminalContent {
	if (!Array.isArray(value) || value.length > 4096) throw new TypeError("Invalid terminal content.");
	return value.map((item: unknown) => {
		if (typeof item === "string") return item;
		if (item === null || typeof item !== "object") throw new TypeError("Invalid terminal content.");
		if ("kind" in item && item.kind === "markdown" && "source" in item && typeof item.source === "string") {
			const document = terminalMarkdown(item.source);
			parseMarkdown(document);
			return document;
		}
		if (
			"kind" in item &&
			item.kind === "image" &&
			"data" in item &&
			typeof item.data === "string" &&
			"alt" in item &&
			typeof item.alt === "string"
		) {
			if (
				("columns" in item && typeof item.columns !== "number") ||
				("rows" in item && typeof item.rows !== "number")
			)
				throw new TypeError("Invalid terminal image size.");
			if ("pngFallback" in item && typeof item.pngFallback !== "string")
				throw new TypeError("Invalid PNG rendition.");
			const image: TerminalImage = {
				kind: "image",
				data: item.data,
				alt: plain(item.alt).trim(),
				...("pngFallback" in item && typeof item.pngFallback === "string" && { pngFallback: item.pngFallback }),
				...("columns" in item && typeof item.columns === "number" && { columns: item.columns }),
				...("rows" in item && typeof item.rows === "number" && { rows: item.rows }),
			};
			imageBytes(image);
			return Object.freeze(image);
		}
		throw new TypeError("Invalid terminal content.");
	});
}

export function contentRows(content: TerminalContent, width: number, capabilities: TerminalCapabilities): ContentRow[] {
	if (!columns(width)) return [];
	const rows: ContentRow[] = [];
	for (const item of content) {
		if (typeof item === "string") {
			for (const text of wrapTerminal(item, width)) rows.push({ text, styled: text });
		} else if (item.kind === "markdown") {
			for (const row of markdownRows(item, width, capabilities.color, capabilities.links)) rows.push(row);
		} else {
			const pixels = imageBytes(item, capabilities.images);
			if (!pixels)
				for (const text of wrapTerminal(`[Image: ${plain(item.alt).trim()}]`, width))
					rows.push({ text, styled: text });
			else {
				const columns = Math.min(width, item.columns ?? 40);
				const height = Math.min(
					256,
					item.rows ?? Math.max(1, Math.ceil(((pixels.height / pixels.width) * columns) / 2)),
				);
				for (let part = 0; part < height; part++)
					rows.push({
						text: "",
						styled: "",
						image: { value: pixels.image, protocol: pixels.protocol, part, height, width: columns },
					});
			}
		}
	}
	return rows;
}

/** Render without opening a terminal. Images use their descriptions. ANSI color and OSC 8 links are opt-in. */
export function renderTerminalContent(
	content: TerminalContent,
	width: number,
	options: { color?: boolean; links?: "osc8" } = {},
): string[] {
	return contentRows(content, width, { ...options, color: options.color ?? false, images: "none" }).map(
		(row) => row.styled,
	);
}

export function imageProtocol(
	{ value: image, protocol, width, height }: NonNullable<ContentRow["image"]>,
	id: number,
): string {
	if (protocol === "iterm2")
		return `\x1b]1337;File=inline=1;width=${width};height=${height};preserveAspectRatio=1:${image.data}\x07`;
	const chunks: string[] = [];
	for (let offset = 0; offset < image.data.length; offset += 4096) {
		const more = offset + 4096 < image.data.length ? 1 : 0;
		chunks.push(
			`\x1b_G${offset ? "" : `a=T,f=100,t=d,q=2,C=1,i=${id},c=${width},r=${height},`}m=${more};${image.data.slice(offset, offset + 4096)}\x1b\\`,
		);
	}
	return chunks.join("");
}
