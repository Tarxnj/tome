import { notifyObserver } from "@tome/spine/observer";
import { messageLimit, readMcpLines } from "./message-reader.ts";
import { McpError, transportError, type McpTransport, type McpTransportMessage } from "./mcp-messages.ts";

export type StreamMcpTransportOptions = {
	/** The server's stdout and stdin. Supply a new pair for each connection. */
	readonly readable: { readonly locked: boolean; getReader(): ReadableStreamDefaultReader<Uint8Array> };
	readonly writable: { readonly locked: boolean; getWriter(): WritableStreamDefaultWriter<Uint8Array> };
	readonly maxMessageBytes?: number;
	readonly ignoreNonRpcOutput?: boolean;
};

type Connection = {
	reader: ReadableStreamDefaultReader<Uint8Array>;
	writer: WritableStreamDefaultWriter<Uint8Array>;
};

/** Exchange newline-delimited JSON-RPC over caller-supplied streams. No process or network access. */
export class StreamMcpTransport implements McpTransport {
	readonly #streams: StreamMcpTransportOptions;
	readonly #lines: ReturnType<typeof readMcpLines>;
	readonly #encoder = new TextEncoder();
	#connection: Connection | undefined;
	#closing?: Promise<void>;
	#writes = 0;

	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;

	constructor(options: StreamMcpTransportOptions) {
		this.#streams = options;
		this.#lines = readMcpLines(messageLimit(options.maxMessageBytes), !!options.ignoreNonRpcOutput, this.#report);
	}

	#report = (cause: unknown) => {
		notifyObserver(() => this.onerror?.(transportError(cause)));
	};

	async start() {
		if (this.#closing) throw new McpError("MCP streams are closed");
		if (this.#connection) return;
		const { readable, writable } = this.#streams;
		if (readable.locked || writable.locked) throw new McpError("MCP streams are already in use");
		const reader = readable.getReader();
		try {
			this.#connection = { reader, writer: writable.getWriter() };
		} catch (error) {
			reader.releaseLock();
			throw error;
		}
		void this.#connection.writer.closed.catch(() => this.close());
		void this.#read(this.#connection.reader);
	}

	async send(message: McpTransportMessage, options?: { readonly signal?: AbortSignal }) {
		options?.signal?.throwIfAborted();
		if (!this.#connection) throw new McpError("MCP streams are not connected");
		this.#writes++;
		try {
			await this.#connection.writer.write(this.#encoder.encode(`${JSON.stringify(message)}\n`));
		} finally {
			this.#writes--;
		}
	}

	async #read(reader: Connection["reader"]) {
		const decoder = new TextDecoder();
		try {
			while (this.#connection) {
				const { done, value } = await reader.read();
				if (done || !this.#connection) break;
				for (const message of this.#lines(decoder.decode(value, { stream: true }))) {
					if (!this.#connection) return;
					notifyObserver(() => this.onmessage?.(message), this.#report);
				}
			}
		} catch (error) {
			if (this.#connection) this.#report(error);
		} finally {
			await this.close();
		}
	}

	close(): Promise<void> {
		const current = this.#connection;
		if (!current) return this.#closing ?? Promise.resolve();
		this.#connection = undefined;
		this.#closing = Promise.resolve().then(() => this.#release(current));
		return this.#closing;
	}

	async #release({ reader, writer }: Connection) {
		const end = writer.desiredSize === null ? writer.closed : this.#writes ? writer.abort() : writer.close();
		const [, output] = await Promise.allSettled([reader.cancel(), end]);
		reader.releaseLock();
		writer.releaseLock();
		if (output.status === "rejected") this.#report(output.reason);
		notifyObserver(() => this.onclose?.());
	}
}
