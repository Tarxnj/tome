import { PassThrough, Transform } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { maxReportLength, parseTerminalKey, type TerminalKey } from "./terminal-keyboard.ts";
import { parseTerminalMouse, type TerminalMouseEvent } from "./terminal-mouse.ts";

// Readline can fold an interrupt into an unfinished escape sequence.
export function endsWithStopKey(sequence: string | undefined) {
	const last = sequence?.at(-1);
	return last === "\x03" || last === "\x04";
}

/** Consume extended input before readline can interpret the parameters as draft text. */
export function terminalInput(mouse?: (event: TerminalMouseEvent) => void, key?: (event: TerminalKey) => void) {
	if (!mouse && !key) return new PassThrough();
	const decoder = new StringDecoder("utf8");
	let buffer = "",
		discarding = false,
		timer: ReturnType<typeof setTimeout> | undefined;
	const stream = new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			buffer += decoder.write(chunk);
			drain();
			callback();
		},
		flush(callback) {
			clearTimeout(timer);
			if (!pendingReport()) stream.push(buffer + decoder.end());
			callback();
		},
		destroy(error, callback) {
			clearTimeout(timer);
			buffer = "";
			callback(error);
		},
	});
	function pendingReport() {
		return buffer.startsWith("\x1b[<") || (key && buffer.startsWith("\x1b[") && /\d/.test(buffer.charAt(2)));
	}
	function drain() {
		clearTimeout(timer);
		while (buffer) {
			const index = buffer.indexOf("\x1b");
			if (index !== 0) {
				const count = index < 0 ? buffer.length : index;
				stream.push(buffer.slice(0, count));
				buffer = buffer.slice(count);
				continue;
			}
			if (buffer === "\x1b" || buffer === "\x1b[") break;
			if (!pendingReport()) {
				stream.push(buffer[0]);
				buffer = buffer.slice(1);
				continue;
			}
			const start = buffer[2] === "<" ? 3 : 2;
			const end = buffer.slice(start).search(/[^\d;:]/);
			if (end < 0) {
				if (buffer.length > maxReportLength) {
					discarding = true;
					buffer = buffer.slice(0, start);
				}
				break;
			}
			const length = start + end + 1;
			const report = buffer.slice(0, length);
			const interrupted = report.endsWith("\x1b") || endsWithStopKey(report);
			buffer = buffer.slice(interrupted ? length - 1 : length);
			if (discarding) {
				discarding = false;
				continue;
			}
			if (start === 3) {
				const event = parseTerminalMouse(report);
				if (event) mouse?.(event);
			} else if (report === "\x1b[200~" || report === "\x1b[201~") {
				stream.push(report);
			} else {
				const event = parseTerminalKey(report);
				if (event) key?.(event);
			}
		}
		if (buffer)
			timer = setTimeout(() => {
				if (!pendingReport()) stream.push(buffer);
				discarding = false;
				buffer = "";
			}, 25);
	}
	return stream;
}
