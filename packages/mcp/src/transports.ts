import { notifyObserver } from "@tome/core/watch";
import { isTransportMessage, McpError, type McpTransport, type McpTransportMessage } from "./mcp-messages.ts";

function decodeMessages(text: string, deliver: (message: McpTransportMessage) => void): void {
	const parsed: unknown = JSON.parse(text);
	if (Array.isArray(parsed)) {
		for (const item of parsed) if (isTransportMessage(item)) deliver(item);
	} else if (isTransportMessage(parsed)) deliver(parsed);
}

export class InMemoryMcpTransport implements McpTransport {
	#peer?: InMemoryMcpTransport;
	#closed = false;
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;

	static createLinkedPair(): [InMemoryMcpTransport, InMemoryMcpTransport] {
		const client = new InMemoryMcpTransport();
		const server = new InMemoryMcpTransport();
		client.#peer = server;
		server.#peer = client;
		return [client, server];
	}

	async start(): Promise<void> {}

	async send(message: McpTransportMessage): Promise<void> {
		if (this.#closed) throw new McpError("MCP transport is closed");
		const peer = this.#peer;
		if (!peer || peer.#closed) throw new McpError("MCP peer transport is closed");
		const cloned = structuredClone(message);
		queueMicrotask(() => {
			if (!peer.#closed) {
				peer.onmessage?.(cloned);
			}
		});
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		this.onclose?.();
		const peer = this.#peer;
		if (peer && !peer.#closed) {
			peer.#closed = true;
			peer.onclose?.();
		}
	}
}

export function createInMemoryMcpPair(): [InMemoryMcpTransport, InMemoryMcpTransport] {
	return InMemoryMcpTransport.createLinkedPair();
}

export type HttpMcpTransportOptions = {
	readonly url: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly fetch?: typeof globalThis.fetch;
	readonly timeoutMs?: number;
};

function parseSseMessages(body: string): McpTransportMessage[] {
	const messages: McpTransportMessage[] = [];
	const blocks = body.replaceAll("\r\n", "\n").split("\n\n");
	for (const block of blocks) {
		const dataLines: string[] = [];
		for (const line of block.split("\n")) {
			if (line.startsWith("data:")) {
				dataLines.push(line.slice(5).trimStart());
			}
		}
		if (dataLines.length === 0) continue;
		const payload = dataLines.join("\n").trim();
		if (!payload) continue;
		decodeMessages(payload, (message) => messages.push(message));
	}
	return messages;
}

export class HttpMcpTransport implements McpTransport {
	readonly #url: string;
	readonly #headers: Readonly<Record<string, string>>;
	readonly #fetch: typeof globalThis.fetch;
	readonly #timeoutMs: number;
	#sessionId: string | undefined;
	#protocolVersion: string | undefined;
	#lifetime = new AbortController();
	#closed = false;

	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;

	constructor(options: HttpMcpTransportOptions) {
		this.#url = options.url;
		this.#headers = { ...(options.headers ?? {}) };
		this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
		this.#timeoutMs = options.timeoutMs ?? 60_000;
	}

	get sessionId(): string | undefined {
		return this.#sessionId;
	}

	async start(): Promise<void> {
		if (this.#lifetime.signal.aborted) this.#lifetime = new AbortController();
		this.#closed = false;
	}

	async send(message: McpTransportMessage, options?: { readonly signal?: AbortSignal }): Promise<void> {
		if (this.#closed) throw new McpError("HTTP MCP transport is closed");
		const headers: Record<string, string> = {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			...this.#headers,
		};
		if (this.#sessionId) {
			headers["mcp-session-id"] = this.#sessionId;
		}

		if (this.#protocolVersion) headers["mcp-protocol-version"] = this.#protocolVersion;
		const signals: AbortSignal[] = [this.#lifetime.signal];
		if (options?.signal) signals.push(options.signal);
		if (this.#timeoutMs > 0) {
			signals.push(AbortSignal.timeout(this.#timeoutMs));
		}
		const signal = signals.length > 1 ? AbortSignal.any(signals) : this.#lifetime.signal;

		const response = await this.#fetch(this.#url, {
			method: "POST",
			headers,
			body: JSON.stringify(message),
			signal,
		});

		if (signal.aborted) {
			await response.body?.cancel().catch(() => {});
			return;
		}

		const nextSessionId = response.headers.get("mcp-session-id");
		if (nextSessionId) this.#sessionId = nextSessionId;

		if (response.status === 202 || response.status === 204) {
			await response.body?.cancel().catch(() => {});
			return;
		}
		if (!response.ok) {
			const errorText = await response.text().catch(() => "");
			throw new McpError(
				`MCP HTTP request failed (${response.status}): ${errorText.slice(0, 300) || response.statusText}`,
				response.status,
			);
		}

		const deliver = (reply: McpTransportMessage) => {
			if (signal.aborted) return;
			if (
				"method" in message &&
				message.method === "initialize" &&
				"id" in message &&
				"id" in reply &&
				reply.id === message.id &&
				"result" in reply
			) {
				const result = reply.result;
				if (
					result &&
					typeof result === "object" &&
					"protocolVersion" in result &&
					typeof result.protocolVersion === "string"
				)
					this.#protocolVersion = result.protocolVersion;
			}
			this.onmessage?.(reply);
		};
		const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
		if (contentType.includes("text/event-stream") && response.body) {
			const reader = response.body.getReader();
			const cancelRead = () => {
				void reader.cancel(signal.reason).catch(() => {});
			};
			signal.addEventListener("abort", cancelRead, { once: true });
			const decoder = new TextDecoder();
			let buffer = "";
			try {
				while (!signal.aborted) {
					const { value, done } = await reader.read();
					if (done || signal.aborted) break;
					buffer += decoder.decode(value, { stream: true });
					let boundary = /\r?\n\r?\n/.exec(buffer);
					while (boundary) {
						const block = buffer.slice(0, boundary.index);
						buffer = buffer.slice(boundary.index + boundary[0].length);
						for (const parsed of parseSseMessages(block)) {
							deliver(parsed);
						}
						boundary = /\r?\n\r?\n/.exec(buffer);
					}
				}
				buffer += decoder.decode().replaceAll("\r\n", "\n");
				if (buffer.trim() && !signal.aborted) {
					for (const parsed of parseSseMessages(buffer)) {
						deliver(parsed);
					}
				}
			} finally {
				signal.removeEventListener("abort", cancelRead);
				reader.releaseLock();
			}
			return;
		}

		const text = await response.text();
		if (signal.aborted || !text.trim()) return;

		decodeMessages(text, deliver);
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		const lifetime = this.#lifetime;
		const sessionId = this.#sessionId;
		const version = this.#protocolVersion;
		this.#sessionId = undefined;
		this.#protocolVersion = undefined;
		lifetime.abort();
		if (sessionId) {
			try {
				const closeSignal = this.#timeoutMs > 0 ? AbortSignal.timeout(Math.min(this.#timeoutMs, 5_000)) : undefined;
				const res = await this.#fetch(this.#url, {
					method: "DELETE",
					headers: {
						...this.#headers,
						"mcp-session-id": sessionId,
						...(version ? { "mcp-protocol-version": version } : {}),
					},
					...(closeSignal === undefined ? {} : { signal: closeSignal }),
				});
				await res.body?.cancel();
				if (!res.ok && res.status !== 404 && res.status !== 405) {
					throw new McpError(`MCP session cleanup failed (${res.status})`, res.status);
				}
			} catch (error) {
				notifyObserver(() => this.onerror?.(error instanceof Error ? error : new McpError(String(error))));
			}
		}
		if (lifetime === this.#lifetime) this.onclose?.();
	}
}
