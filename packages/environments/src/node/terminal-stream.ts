/** A byte cursor is valid for one running shell. It counts output before any text decoding. */
export interface TerminalSlice {
	readonly bytes: Buffer;
	/** Position of the first byte. */
	readonly offset: number;
	/** Cursor for the next read, including any output skipped since the requested position. */
	readonly next: number;
	readonly skipped: number;
}

/** Retain the newest bytes of a running terminal in a fixed-size circular buffer. */
export class TerminalBuffer {
	readonly #capacity: number;
	#bytes?: Buffer;
	#position = 0;
	constructor(capacity = 128 * 1024) {
		if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 0x7fffffff)
			throw new RangeError("Invalid terminal history size.");
		this.#capacity = capacity;
	}
	get position() {
		return this.#position;
	}
	append(chunk: Uint8Array) {
		if (chunk.length === 0) return;
		this.#bytes ??= Buffer.alloc(this.#capacity);
		const ring = this.#bytes;
		const keep = Math.min(chunk.length, this.#capacity);
		this.#position += chunk.length;
		const start = (this.#position - keep) % ring.length;
		const offset = chunk.length - keep;
		const span = Math.min(keep, ring.length - start);
		ring.set(chunk.subarray(offset, offset + span), start);
		if (span < keep) ring.set(chunk.subarray(offset + span));
	}
	/** Return an owned copy suitable for sending asynchronously while output continues. */
	read(cursor = 0): TerminalSlice {
		if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > this.#position)
			throw new RangeError("Invalid terminal cursor.");
		const offset = Math.max(cursor, this.#position - this.#capacity);
		const size = this.#position - offset;
		const bytes = Buffer.allocUnsafe(size);
		if (this.#bytes && size) {
			const start = offset % this.#capacity;
			const written = this.#bytes.copy(bytes, 0, start, start + size);
			if (written < size) this.#bytes.copy(bytes, written, 0, size - written);
		}
		return { offset, bytes, next: this.#position, skipped: offset - cursor };
	}
	/** Replay for a UTF-8 stream. Only skip continuation bytes after an overrun resets the decoder. */
	resume(cursor = 0): TerminalSlice {
		const part = this.read(cursor);
		if (!part.skipped) return part;
		let trim = 0;
		while (trim < 3 && ((part.bytes[trim] ?? 0) & 0xc0) === 0x80) trim++;
		if (!trim) return part;
		return {
			bytes: part.bytes.subarray(trim),
			offset: part.offset + trim,
			next: part.next,
			skipped: part.skipped + trim,
		};
	}
}

// Leave a split UTF-8 character for the next text read. Raw attachments always receive every byte.
export function completeBytes(bytes: Buffer) {
	for (let i = bytes.length - 1; i >= Math.max(0, bytes.length - 3); i--) {
		const byte = bytes.readUInt8(i);
		if ((byte & 0xc0) === 0x80) continue;
		if (byte < 0xc2 || byte > 0xf4) break;
		const width = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
		if (bytes.length - i < width) return i;
		break;
	}
	return bytes.length;
}
