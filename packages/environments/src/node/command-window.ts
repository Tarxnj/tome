import { characterEnd } from "@tome/kit/output";
import type { ShellOutputSkip, ShellOutputWindow } from "../execution-env.ts";

export function countByteNewlines(bytes: Uint8Array): number {
	let count = 0;
	for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) count++;
	return count;
}

// Inspect only the oldest chunk. Retain one complete character or newline at
// the boundary so consumers can distinguish a complete line from its tail.
function dropPrefix(head: Buffer, bytes: number, lines: number, window: ShellOutputWindow): number {
	const extra = bytes - Math.ceil(window.maxBytes) - 1;
	if (!(window.maxBytes > 0) || !(window.maxLines >= 1) || extra >= head.length) return head.length;
	const bySize = characterEnd(head, Math.max(0, extra));
	let cursor = 0;
	while (lines > window.maxLines) {
		const newline = head.indexOf(10, cursor);
		if (newline < 0) return head.length;
		cursor = newline + 1;
		lines--;
	}
	return Math.max(bySize, cursor - 1);
}

export class LiveOutputWindow {
	readonly #window: ShellOutputWindow;
	readonly #emit: (text: string, stream: "stdout" | "stderr", skipped?: ShellOutputSkip) => void;
	#segments: { stream: "stdout" | "stderr"; bytes: Buffer }[] = [];
	#pendingBytes = 0;
	#pendingNewlines = 0;
	#skippedBytes = 0;
	#skippedNewlines = 0;
	#skippedEndsWithNewline = false;
	#skippedStream: "stdout" | "stderr" = "stdout";
	#emittedOnce = false;
	#readyAt = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#closed = false;

	constructor(
		window: ShellOutputWindow,
		emit: (text: string, stream: "stdout" | "stderr", skipped?: ShellOutputSkip) => void,
	) {
		this.#window = window;
		this.#emit = emit;
	}

	push(text: string, stream: "stdout" | "stderr", schedule = true): void {
		if (!text || this.#closed) return;
		const bytes = Buffer.from(text, "utf8");
		const newlines = countByteNewlines(bytes);
		this.#segments.push({ stream, bytes });
		this.#pendingBytes += bytes.length;
		this.#pendingNewlines += newlines;
		this.#trim();
		if (!schedule) return;
		if (!this.#emittedOnce && this.#timer === undefined) {
			this.#emittedOnce = true;
			this.flush();
			return;
		}
		if (this.#timer === undefined) {
			const delay = Math.max(0, this.#readyAt - Date.now());
			this.#timer = setTimeout(() => {
				this.#timer = undefined;
				this.flush();
			}, delay);
		}
	}

	#trim(): void {
		while (this.#segments[0]) {
			const head = this.#segments[0];
			const cut = dropPrefix(head.bytes, this.#pendingBytes, this.#pendingNewlines, this.#window);
			if (!cut) return;
			const lines = countByteNewlines(head.bytes.subarray(0, cut));
			this.#pendingBytes -= cut;
			this.#pendingNewlines -= lines;
			this.#skippedBytes += cut;
			this.#skippedNewlines += lines;
			this.#skippedEndsWithNewline = head.bytes[cut - 1] === 10;
			this.#skippedStream = head.stream;
			if (cut < head.bytes.length) {
				head.bytes = head.bytes.subarray(cut);
				return;
			}
			this.#segments.shift();
		}
	}

	flush(): void {
		if (this.#closed || (this.#segments.length === 0 && this.#skippedBytes === 0)) return;
		const segments = this.#segments;
		const skippedBytes = this.#skippedBytes;
		const skippedNewlines = this.#skippedNewlines;
		const skippedEndsWithNewline = this.#skippedEndsWithNewline;
		const skippedStream = this.#skippedStream;
		const emittedBytes = this.#pendingBytes;
		this.#segments = [];
		this.#pendingBytes = 0;
		this.#pendingNewlines = 0;
		this.#skippedBytes = 0;
		this.#skippedNewlines = 0;
		this.#skippedEndsWithNewline = false;
		this.#skippedStream = "stdout";
		const minIntervalMs = Number.isFinite(this.#window.minIntervalMs) ? Math.max(0, this.#window.minIntervalMs) : 0;
		const paceMs =
			Number.isFinite(this.#window.bytesPerSecond) && this.#window.bytesPerSecond > 0
				? (emittedBytes * 1000) / this.#window.bytesPerSecond
				: 0;
		this.#readyAt = Date.now() + Math.max(minIntervalMs, paceMs);
		let pendingSkip: ShellOutputSkip | undefined =
			skippedBytes > 0
				? {
						bytes: skippedBytes,
						newlines: skippedNewlines,
						endsWithNewline: skippedEndsWithNewline,
					}
				: undefined;

		const parts: Buffer[] = [];
		for (const [i, segment] of segments.entries()) {
			if (this.#closed) return;
			parts.push(segment.bytes);
			if (segments[i + 1]?.stream === segment.stream) continue;
			const text = parts.length === 1 ? segment.bytes.toString("utf8") : Buffer.concat(parts).toString("utf8");
			this.#emit(text, segment.stream, pendingSkip);
			pendingSkip = undefined;
			parts.length = 0;
		}
		if (pendingSkip !== undefined && !this.#closed) {
			this.#emit("", skippedStream, pendingSkip);
		}
	}

	stop(): void {
		this.#closed = true;
		if (this.#timer !== undefined) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		this.#segments = [];
		this.#pendingBytes = 0;
		this.#pendingNewlines = 0;
		this.#skippedBytes = 0;
		this.#skippedNewlines = 0;
		this.#skippedEndsWithNewline = false;
		this.#skippedStream = "stdout";
	}

	finish(): void {
		this.flush();
		this.stop();
	}
}
