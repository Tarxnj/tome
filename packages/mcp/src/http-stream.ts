import { cancelStream } from "@tome/ai/utils/abort";
import { MessageReader } from "./message-reader.ts";
import { delay } from "@tome/spine/platform";
import { isTransportMessage, McpError, type McpTransportMessage } from "./mcp-messages.ts";

function decodeMessages(text: string, deliver: (message: McpTransportMessage) => void, atEnd = false) {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		// A cut-off final block is not a delivered event. A complete but malformed block is an error.
		if (atEnd && error instanceof SyntaxError) return false;
		throw error;
	}
	let delivered = false;
	for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
		if (!isTransportMessage(item)) continue;
		deliver(item);
		delivered = true;
	}
	return delivered;
}

export async function* responseChunks(response: Response, signal: AbortSignal) {
	if (!response.body) return;
	const reader = response.body.getReader();
	const cancel = () => {
		cancelStream(reader, signal.reason);
	};
	signal.addEventListener("abort", cancel, { once: true });
	const decoder = new TextDecoder();
	try {
		while (!signal.aborted) {
			const { value, done } = await reader.read();
			if (done || signal.aborted) break;
			yield decoder.decode(value, { stream: true });
		}
		if (!signal.aborted) yield decoder.decode();
	} finally {
		signal.removeEventListener("abort", cancel);
		cancel();
		reader.releaseLock();
	}
}

export class InterruptedStream extends McpError {}

// The cursor belongs to one event stream, never to the server or a different tool call.
export class EventCursor {
	lastId = "";
	serverDelay = 0;
	#attempt = 0;

	event(block: string, deliver: (message: McpTransportMessage) => void, atEnd = false) {
		let lastId = this.lastId;
		let serverDelay = this.serverDelay;
		const data: string[] = [];
		for (const line of block.split("\n")) {
			const separator = line.indexOf(":");
			const key = separator < 0 ? line : line.slice(0, separator);
			const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
			if (key === "data") data.push(value);
			if (key === "id" && /^[\x20-\x7e]*$/.test(value)) lastId = value;
			if (key === "retry" && /^\d+$/.test(value)) serverDelay = Math.min(Number(value), 2_147_483_647);
		}
		const body = data.join("\n").trim();
		if (body) {
			if (!decodeMessages(body, deliver, atEnd)) return;
			this.#attempt = 0;
		} else if (atEnd) return;
		this.lastId = lastId;
		this.serverDelay = serverDelay;
	}

	async wait(signal: AbortSignal) {
		// Four retries after a broken stream. A server-specified delay is a lower bound.
		if (this.#attempt === 4) throw new InterruptedStream("MCP event stream did not recover. Reconnect the server.");
		const backoff = 500 * 2 ** this.#attempt++;
		await delay(Math.max(this.serverDelay, backoff), undefined, { signal, ref: false });
	}
}

export function isEventStream(response: Response) {
	return response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "text/event-stream";
}

export async function readReply(
	response: Response,
	signal: AbortSignal,
	deliver: (reply: McpTransportMessage) => void,
	cursor: EventCursor,
	limit: number,
	complete?: () => boolean,
) {
	const events = isEventStream(response);
	const reader = new MessageReader(events ? "event" : "json", limit);
	for await (const chunk of responseChunks(response, signal)) {
		for (const block of reader.push(chunk)) {
			cursor.event(block, deliver);
			if (signal.aborted || complete?.()) return;
		}
	}
	const last = reader.finish();
	if (signal.aborted || !last.trim()) return;
	if (events) cursor.event(last, deliver, true);
	else decodeMessages(last, deliver);
}
