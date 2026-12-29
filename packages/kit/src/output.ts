import { notifyObserver } from "./state/observer.ts";
export type OutputLimits = { readonly maxBytes: number; readonly maxLines: number; readonly retain: "head" | "tail" };
export type BoundedOutput = { readonly text: string; readonly droppedBytes: number; readonly droppedLines: number };
export type OutputSlice = BoundedOutput & { readonly bytes: number };
export interface OutputSkip {
	readonly bytes: number;
	readonly newlines: number;
	readonly endsWithNewline: boolean;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const nativeBuffer = typeof Buffer === "undefined" ? undefined : Buffer;
const nonAscii = /\P{ASCII}/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: strips disallowed ASCII control chars from tool output
const invalidOutput = /[\u0000-\u0008\u000b-\u001f\ufff9-\ufffb]/g;

export function utf8ByteLength(text: string): number {
	if (nativeBuffer) return nativeBuffer.byteLength(text, "utf8");
	const first = text.search(nonAscii);
	if (first === -1) return text.length;
	let size = first;
	for (let i = first; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code <= 127) size++;
		else if (code <= 2047) size += 2;
		else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
			const next = text.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				size += 4;
				i++;
			} else size += 3;
		} else size += 3;
	}
	return size;
}

export function sanitizeOutput(text: string): string {
	let plain = "",
		from = 0,
		nextBell = -2;
	for (let at = text.indexOf("\x1b"); at !== -1; at = text.indexOf("\x1b", from)) {
		plain += text.slice(from, at);
		let end = at + 1;
		if ("]PX^_".includes(text[end] ?? "\0")) {
			if (nextBell !== -1 && nextBell <= end) nextBell = text.indexOf("\x07", end + 1);
			const bell = nextBell,
				stop = text.indexOf("\x1b", end + 1);
			if (bell !== -1 && (stop === -1 || bell < stop)) end = bell + 1;
			else if (stop !== -1 && text[stop + 1] === "\\") end = stop + 2;
		}
		if (end === at + 1) {
			if (text[end] === "[") {
				let cursor = end + 1;
				while (cursor < text.length && text.charCodeAt(cursor) >= 0x30 && text.charCodeAt(cursor) <= 0x3f) cursor++;
				while (cursor < text.length && text.charCodeAt(cursor) >= 0x20 && text.charCodeAt(cursor) <= 0x2f) cursor++;
				if (text.charCodeAt(cursor) >= 0x40 && text.charCodeAt(cursor) <= 0x7e) end = cursor + 1;
			}
			if (end === at + 1) {
				let cursor = end;
				while (cursor < text.length && text.charCodeAt(cursor) >= 0x20 && text.charCodeAt(cursor) <= 0x2f) cursor++;
				if (text.charCodeAt(cursor) >= 0x30 && text.charCodeAt(cursor) <= 0x7e) end = cursor + 1;
			}
		}
		from = end;
	}
	return (plain + text.slice(from)).replace(invalidOutput, "");
}

function newlines(text: string): number {
	let count = 0;
	for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) count++;
	return count;
}

/** Count LF-terminated lines, including an unterminated last line, in text or its UTF-8 bytes. */
export function countLines(input: string | Uint8Array): number {
	if (!input.length) return 0;
	if (typeof input === "string") return newlines(input) + Number(!input.endsWith("\n"));
	let count = 0;
	for (let at = input.indexOf(10); at !== -1; at = input.indexOf(10, at + 1)) count++;
	return count + (input[input.length - 1] === 10 ? 0 : 1);
}

function isContinuation(bytes: Uint8Array, offset: number) {
	return ((bytes[offset] ?? 0) & 192) === 128;
}
export function characterEnd(bytes: Uint8Array, offset: number): number {
	while (offset > 0 && isContinuation(bytes, offset)) offset--;
	return offset;
}

function characterStart(bytes: Uint8Array, offset: number): number {
	while (offset < bytes.length && isContinuation(bytes, offset)) offset++;
	return offset;
}

function headRange(bytes: Uint8Array, limits: OutputLimits): [number, number] {
	if (limits.maxLines === 0 || limits.maxBytes === 0) return [0, 0];
	let end = bytes.length;
	let count = 0;
	for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) {
		if (++count === limits.maxLines) {
			end = at + 1;
			break;
		}
	}
	if (end > limits.maxBytes) {
		const lastBreak = bytes.lastIndexOf(10, limits.maxBytes - 1);
		end = lastBreak < 0 ? characterEnd(bytes, limits.maxBytes) : lastBreak + 1;
	}
	return [0, end];
}

function tailRange(bytes: Uint8Array, limits: OutputLimits): [number, number] {
	if (limits.maxLines === 0 || limits.maxBytes === 0) return [bytes.length, bytes.length];
	const last = bytes[bytes.length - 1] === 10 ? bytes.length - 2 : bytes.length - 1;
	let start = 0,
		count = 1;
	for (let at = last < 0 ? -1 : bytes.lastIndexOf(10, last); at !== -1; ) {
		if (count === limits.maxLines) {
			start = at + 1;
			break;
		}
		count++;
		at = at === 0 ? -1 : bytes.lastIndexOf(10, at - 1);
	}
	if (bytes.length - start > limits.maxBytes) {
		const from = bytes.length - limits.maxBytes;
		const firstBreak = bytes.indexOf(10, from - 1);
		start = firstBreak >= 0 && firstBreak + 1 < bytes.length ? firstBreak + 1 : characterStart(bytes, from);
	}
	return [start, bytes.length];
}

function wholeLimits({ maxBytes, maxLines, retain }: OutputLimits): OutputLimits {
	return {
		retain,
		maxBytes: maxBytes > 0 ? (retain === "head" ? Math.floor(maxBytes) : Math.ceil(maxBytes)) : 0,
		maxLines: maxLines > 0 ? Math.floor(maxLines) : 0,
	};
}

export function boundOutput(text: string, requested: OutputLimits): OutputSlice {
	const limits = wholeLimits(requested);
	const bytes = encoder.encode(text);
	const [start, end] = limits.retain === "head" ? headRange(bytes, limits) : tailRange(bytes, limits);
	const retained = bytes.subarray(start, end);
	const size = retained.length;
	const kept = size === bytes.length ? text : decoder.decode(retained);
	return {
		text: kept,
		bytes: size,
		droppedBytes: bytes.length - size,
		droppedLines: countLines(bytes) - countLines(retained),
	};
}

/** Keep one boundary character or newline for nonempty live tails. */
export function outputWindowStart(bytes: Uint8Array, byteLimit: number, lineLimit: number): number {
	const { maxBytes, maxLines } = wholeLimits({ maxBytes: byteLimit, maxLines: lineLimit, retain: "tail" });
	if (maxBytes <= 0 || maxLines <= 0) return bytes.length;
	const byteEdge = bytes.length > maxBytes ? characterEnd(bytes, bytes.length - maxBytes - 1) : 0;
	let lineEdge = 0;
	let count = 0;
	for (let i = bytes.lastIndexOf(10); i !== -1; i = bytes.lastIndexOf(10, i - 1)) {
		if (++count > maxLines) {
			lineEdge = i;
			break;
		}
		if (i === 0) break;
	}
	return Math.max(byteEdge, lineEdge);
}

function margin(text: string, limits: OutputLimits): string {
	const bytes = encoder.encode(text);
	const cut = outputWindowStart(bytes, limits.maxBytes, limits.maxLines);
	return cut === 0 ? text : decoder.decode(bytes.subarray(cut));
}

export class OutputBuffer {
	readonly #limits: OutputLimits;
	readonly #decoder = new TextDecoder("utf-8", { ignoreBOM: true });
	#started = false;
	#previous = "";
	#block = "";
	#blockBytes = 0;
	#blockLines = 0;
	#previousBytes = 0;
	#totalBytes = 0;
	#totalNewlines = 0;
	#terminated = true;
	#headComplete = false;
	#pendingHighSurrogate = "";

	constructor(limits: OutputLimits) {
		this.#limits = wholeLimits(limits);
	}

	get storedBytes(): number {
		return this.#previousBytes + this.#blockBytes;
	}

	push(chunk: string | Uint8Array, skipped?: OutputSkip): boolean {
		if (skipped !== undefined && this.#limits.retain !== "tail")
			throw new Error("Skipped output requires tail retention");
		const pending = typeof chunk === "string" || skipped !== undefined ? this.#decoder.decode() : "";
		let text = typeof chunk === "string" ? chunk : this.#decoder.decode(chunk, { stream: true });
		const atStart = !this.#started && pending === "" && skipped === undefined;
		if (pending !== "" || text !== "" || skipped !== undefined) this.#started = true;
		if (atStart && typeof chunk !== "string" && text.startsWith("\ufeff")) text = text.slice(1);
		if (skipped === undefined) return this.#appendString(pending + text);
		this.#appendString(pending);
		if (skipped.bytes !== 0) {
			this.#flushSurrogate();
			this.#totalBytes += skipped.bytes;
			this.#totalNewlines += skipped.newlines;
			this.#terminated = skipped.endsWithNewline;
			this.#retain("");
		}
		this.#appendString(text);
		return true;
	}

	end(): void {
		this.#appendString(this.#decoder.decode());
		this.#flushSurrogate();
	}

	#flushSurrogate(): void {
		this.#append(this.#pendingHighSurrogate);
		this.#pendingHighSurrogate = "";
	}

	#appendString(text: string): boolean {
		text = this.#pendingHighSurrogate + text;
		const last = text.charCodeAt(text.length - 1);
		this.#pendingHighSurrogate = last >= 0xd800 && last <= 0xdbff ? text.slice(-1) : "";
		return this.#append(this.#pendingHighSurrogate === "" ? text : text.slice(0, -1));
	}

	#retain(text: string, bytes = utf8ByteLength(text)) {
		this.#previous = text;
		this.#previousBytes = bytes;
		this.#block = "";
		this.#blockBytes = 0;
		this.#blockLines = 0;
	}

	#append(text: string): boolean {
		if (text === "") return false;
		const bytes = utf8ByteLength(text);
		const lines = newlines(text);
		this.#totalBytes += bytes;
		this.#totalNewlines += lines;
		this.#terminated = text.endsWith("\n");
		if (this.#headComplete) return true;
		this.#block += text;
		this.#blockBytes += bytes;
		this.#blockLines += lines;
		const { retain, maxBytes, maxLines } = this.#limits;
		if (retain === "head") {
			if (this.#blockBytes > maxBytes || this.#blockLines > maxLines) {
				const kept = boundOutput(this.#block, this.#limits);
				this.#retain(kept.text, kept.bytes);
				this.#headComplete = true;
			} else this.#headComplete = this.#blockLines === maxLines;
		} else if (this.#blockBytes > maxBytes || this.#blockLines > maxLines) {
			// The new block now contains the entire visible tail. Drop the previous block in one step.
			if (bytes > maxBytes || lines > maxLines) this.#retain(margin(text, this.#limits));
			else this.#retain(this.#block, this.#blockBytes);
		}
		return true;
	}

	snapshot(): BoundedOutput {
		const text = this.#previous + this.#block;
		if (this.#limits.retain === "tail") this.#retain(margin(text, this.#limits));
		const kept = boundOutput(text, this.#limits);
		const keptLines = countLines(kept.text);
		return {
			text: sanitizeOutput(kept.text),
			droppedBytes: this.#totalBytes - kept.bytes,
			droppedLines: this.#totalNewlines + (this.#terminated ? 0 : 1) - keptLines,
		};
	}
}

export const PROGRESS_BYTES_PER_SECOND = 100 * 1024;

export type ProgressClock = {
	readonly now: () => number;
	readonly setTimer: (callback: () => void, delayMs: number) => () => void;
};
const wallClock: ProgressClock = {
	now: () => Date.now(),
	setTimer: (callback, delayMs) => {
		const handle = setTimeout(callback, delayMs);
		return () => clearTimeout(handle);
	},
};

type ProgressWaiter = {
	promise: Promise<void>;
	resolve(value: void | PromiseLike<void>): void;
	reject(reason?: unknown): void;
};

export class Progress {
	readonly #write: () => Promise<number>;
	readonly #report: (error: unknown) => void;
	readonly #interval: number;
	readonly #clock: ProgressClock;
	#timer: (() => void) | undefined;
	#writing: Promise<void> | undefined;
	#waiters: ProgressWaiter[] = [];
	#changed = false;
	#closed = false;
	#readyAt = 0;

	constructor(
		write: () => Promise<number>,
		onError: (error: unknown) => void,
		minIntervalMs: number,
		clock: ProgressClock = wallClock,
	) {
		this.#write = write;
		this.#report = onError;
		this.#interval = minIntervalMs;
		this.#clock = clock;
	}

	mark(): void {
		this.#changed = true;
		this.#schedule();
	}

	markAndWait(): Promise<void> {
		if (this.#closed) return Promise.resolve();
		const waiter = Promise.withResolvers<void>();
		this.#waiters.push(waiter);
		this.mark();
		return waiter.promise;
	}

	async stop(): Promise<ProgressWaiter[]> {
		this.#closed = true;
		this.#timer?.();
		this.#timer = undefined;
		await this.#writing;
		return this.#waiters.splice(0);
	}

	#schedule(): void {
		if (this.#closed || this.#timer !== undefined || this.#writing !== undefined) return;
		const now = this.#clock.now();
		const delay = this.#readyAt - now;
		if (delay <= 0) this.#flush(now);
		else {
			let fired = false;
			const cancel = this.#clock.setTimer(() => {
				fired = true;
				this.#timer = undefined;
				this.#schedule();
			}, delay);
			if (!fired && !this.#closed) this.#timer = cancel;
		}
	}

	#flush(started: number): void {
		if (this.#closed || !this.#changed || this.#writing) return;
		this.#changed = false;
		const batch = this.#waiters.splice(0);
		const write = Promise.withResolvers<number>();
		this.#writing = write.promise
			.then(
				(bytes) => {
					this.#readyAt = started + Math.max(this.#interval, (bytes * 1000) / PROGRESS_BYTES_PER_SECOND);
					for (const waiter of batch) waiter.resolve();
				},
				(error: unknown) => {
					this.#readyAt = started + this.#interval;
					for (const waiter of batch) waiter.reject(error);
					notifyObserver(() => this.#report(error));
				},
			)
			.finally(() => {
				this.#writing = undefined;
				if (this.#changed) this.#schedule();
			});
		try {
			write.resolve(this.#write());
		} catch (error) {
			write.reject(error);
		}
	}
}

export function ownedSlice(text: string, start: number, end = text.length): string {
	const result = text.slice(start, end);
	return result.concat("\0").slice(0, result.length);
}

export const DEFAULT_MAX_LINES = 2000;
export const DEFAULT_MAX_BYTES = 50 * 1024;

export interface TruncationOptions {
	maxLines?: number;
	maxBytes?: number;
}

export interface TruncationResult {
	content: string;
	truncated: boolean;
	truncatedBy: "lines" | "bytes" | null;
	totalLines: number;
	totalBytes: number;
	outputLines: number;
	outputBytes: number;
	firstLineExceedsLimit: boolean;
	maxLines: number;
	maxBytes: number;
}

function splitLines(text: string): string[] {
	if (!text.length) return [];
	const lines = text.split("\n");
	if (text.endsWith("\n")) lines.pop();
	return lines;
}

export function formatSize(bytes: number): string {
	return bytes < 1024
		? `${bytes}B`
		: bytes < 1048576
			? `${(bytes / 1024).toFixed(1)}KB`
			: `${(bytes / 1048576).toFixed(1)}MB`;
}

export function truncateHead(text: string, options: TruncationOptions = {}): TruncationResult {
	return truncateHeadOf(text, { lines: splitLines(text).length, bytes: utf8ByteLength(text) }, options);
}

export function truncateHeadOf(
	prefix: string,
	totals: { readonly lines: number; readonly bytes: number },
	options: TruncationOptions = {},
): TruncationResult {
	const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
	const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
	const result: TruncationResult = {
		content: prefix,
		truncated: false,
		truncatedBy: null,
		totalLines: totals.lines,
		totalBytes: totals.bytes,
		outputLines: totals.lines,
		outputBytes: totals.bytes,
		firstLineExceedsLimit: false,
		maxLines,
		maxBytes,
	};
	if (totals.lines <= maxLines && totals.bytes <= maxBytes) return result;
	if (maxLines <= 0 || maxBytes <= 0) {
		const byBytes = maxBytes <= 0 && (maxLines > 0 || totals.bytes > 0);
		return {
			...result,
			content: "",
			truncated: true,
			truncatedBy: byBytes ? "bytes" : "lines",
			outputLines: 0,
			outputBytes: 0,
			firstLineExceedsLimit: byBytes && totals.lines > 0,
		};
	}
	const lines = splitLines(prefix);
	const truncatedPrefix = totals.bytes > maxBytes && utf8ByteLength(prefix) < totals.bytes && !prefix.endsWith("\n");
	let firstLineExceedsLimit = lines[0] !== undefined && utf8ByteLength(lines[0]) > maxBytes;
	if (truncatedPrefix && lines.length > 0) {
		if (lines.length === 1) firstLineExceedsLimit = true;
		else lines.pop();
	}
	const kept: string[] = [];
	let used = 0;
	for (const [index, line] of lines.entries()) {
		if (firstLineExceedsLimit || index >= maxLines) break;
		const cost = utf8ByteLength(line) + (index ? 1 : 0);
		if (used + cost > maxBytes) {
			result.truncatedBy = "bytes";
			break;
		}
		kept.push(line);
		used += cost;
	}
	if (!firstLineExceedsLimit && result.truncatedBy === null && totals.bytes > maxBytes && kept.length < maxLines) {
		result.truncatedBy = "bytes";
	}
	return {
		...result,
		content: kept.join("\n"),
		truncated: true,
		truncatedBy: firstLineExceedsLimit
			? "bytes"
			: (result.truncatedBy ?? (kept.length < totals.lines ? "lines" : "bytes")),
		outputLines: kept.length,
		outputBytes: used,
		firstLineExceedsLimit,
	};
}
