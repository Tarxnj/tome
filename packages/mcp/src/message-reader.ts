import { utf8ByteLength } from "@tome/spine/output";
import { isTransportMessage, McpError } from "./mcp-messages.ts";

export function messageLimit(bytes = 16 * 1024 * 1024, field = "maxMessageBytes") {
	if (!Number.isSafeInteger(bytes) || bytes < 1) throw new RangeError(`${field} must be a positive safe integer.`);
	return bytes;
}

/** Bound each decoded JSON reply, event or process line independently, including partial frames. */
export class MessageReader {
	readonly #format: "line" | "event" | "json";
	readonly #limit: number;
	#bytes = 0;
	#line = "";
	#event = "";
	#afterCR = false;

	constructor(format: "line" | "event" | "json", limit: number) {
		this.#format = format;
		this.#limit = limit;
	}

	*push(chunk: string) {
		if (this.#format === "event" && chunk) {
			// A CR already ended the line even if its optional LF arrives in a later chunk.
			if (this.#afterCR && chunk.startsWith("\n")) chunk = chunk.slice(1);
			this.#afterCR = chunk.endsWith("\r");
			if (chunk.includes("\r")) chunk = chunk.replace(/\r\n?/g, "\n");
		}
		let start = 0;
		while (start < chunk.length) {
			const end = this.#format === "json" ? -1 : chunk.indexOf("\n", start);
			const piece = end < 0 ? chunk.slice(start) : chunk.slice(start, end);
			this.#bytes += utf8ByteLength(piece);
			if (this.#bytes > this.#limit) throw new McpError(`MCP message exceeds the limit of ${this.#limit} bytes.`);
			this.#line += piece;
			if (end < 0) return;
			start = end + 1;
			if (this.#format === "event" && this.#line) {
				this.#event += `${this.#line}\n`;
				this.#line = "";
				this.#bytes++;
				continue;
			}
			const message = this.finish();
			if (message) yield message;
		}
	}

	finish() {
		const result = this.#event + this.#line;
		this.#line = "";
		this.#event = "";
		this.#bytes = 0;
		return result;
	}
}

/** Split stdout incrementally. Ignore diagnostic text only when requested. */
export function readMcpLines(limit: number, ignoreLogs: boolean, report: (error: Error) => void) {
	const lines = new MessageReader("line", limit);
	return function* read(chunk: string) {
		for (const raw of lines.push(chunk)) {
			if (!raw.trim()) continue;
			let value: unknown;
			try {
				value = JSON.parse(raw);
			} catch {
				if (!ignoreLogs) report(new McpError("Invalid JSON-RPC message from MCP server"));
				continue;
			}
			if (isTransportMessage(value)) yield value;
			else if (!ignoreLogs) report(new McpError("Received non-JSON-RPC message from MCP server"));
			else if (value && typeof value === "object" && "jsonrpc" in value)
				report(new McpError("Invalid JSON-RPC message from MCP server"));
		}
	};
}
