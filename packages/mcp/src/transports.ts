import { mcpEndpointProblem } from "./http-endpoint.ts";
import { messageLimit } from "./message-reader.ts";
import { EventCursor, InterruptedStream, isEventStream, readReply, responseChunks } from "./http-stream.ts";
import { RequestHeaders } from "./request-headers.ts";
import { isRecord } from "@tome/kit/json";
import { cancelStream } from "@tome/ai/utils/abort";
import { notifyObserver } from "@tome/kit/observer";
import { raceWithAbort } from "@tome/kit/platform";
import {
	MCP_STATELESS_VERSION,
	type McpToolDefinition,
	mcpTimeout,
	transportError,
	McpError,
	HeaderMismatch,
	isTransportMessage,
	type McpTransport,
	type McpTransportMessage,
} from "./mcp-messages.ts";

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
		const peer = this.#peer;
		if (peer) peer.#closed = true;
		notifyObserver(() => this.onclose?.());
		notifyObserver(() => peer?.onclose?.());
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
	/** Maximum bytes per JSON response or individual event. Defaults to 16 MiB. */
	readonly maxMessageBytes?: number;
};

export class HttpMcpTransport implements McpTransport {
	#routing = new RequestHeaders();
	bindTools(tools: readonly McpToolDefinition[], report: (error: Error) => void) {
		return this.#routing.bind(tools, report);
	}
	readonly #url: string;
	readonly #headers: Readonly<Record<string, string>>;
	readonly #fetch: typeof globalThis.fetch;
	readonly #timeoutMs: number;
	readonly #limit: number;
	#sessionId: string | undefined;
	#protocolVersion: string | undefined;
	#lifetime = new AbortController();
	#closed = false;

	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;

	constructor(options: HttpMcpTransportOptions) {
		const address = new URL(options.url, globalThis.location?.href);
		const problem = mcpEndpointProblem(address, new Headers(options.headers).has("authorization"));
		if (problem) throw new TypeError(problem);
		this.#url = address.href;
		this.#headers = { ...(options.headers ?? {}) };
		const send = options.fetch ?? globalThis.fetch.bind(globalThis);
		this.#fetch = (url, options) => send(url, { ...options, credentials: "omit", redirect: "error" });
		this.#timeoutMs = mcpTimeout(options.timeoutMs);
		this.#limit = messageLimit(options.maxMessageBytes);
	}

	get sessionId(): string | undefined {
		return this.#sessionId;
	}

	async start(): Promise<void> {
		const previous = this.#sessionId || this.#protocolVersion ? this.#endSession() : undefined;
		if (this.#lifetime.signal.aborted) this.#lifetime = new AbortController();
		this.#closed = false;
		await previous;
	}

	async #events(signal: AbortSignal, cursor: EventCursor) {
		const sessionId = this.#sessionId;
		const response = await this.#fetch(this.#url, {
			method: "GET",
			headers: {
				...this.#headers,
				accept: "text/event-stream",
				...(sessionId && { "mcp-session-id": sessionId }),
				...(this.#protocolVersion && { "mcp-protocol-version": this.#protocolVersion }),
				...(cursor.lastId && { "last-event-id": cursor.lastId }),
			},
			signal,
		});
		if (signal.aborted || response.status === 405) {
			cancelStream(response.body);
			return;
		}
		if (!response.ok || !isEventStream(response)) {
			cancelStream(response.body);
			const error = new McpError(`MCP event stream unavailable (${response.status})`, response.status);
			await this.#expire(sessionId, error);
			throw error;
		}
		return response;
	}

	async #expire(sessionId: string | undefined, error: McpError) {
		if (error.code === 404 && sessionId && sessionId === this.#sessionId) {
			this.#sessionId = undefined;
			notifyObserver(() => this.onerror?.(error));
			await this.close();
		}
	}

	async listen(request: AbortSignal, onResume?: () => void) {
		const signal = AbortSignal.any([this.#lifetime.signal, request]);
		signal.throwIfAborted();
		const cursor = new EventCursor();
		let interrupted = false;
		while (!signal.aborted) {
			try {
				const response = await this.#events(signal, cursor);
				if (!response) return;
				if (interrupted) onResume?.();
				await readReply(
					response,
					signal,
					(message) => {
						if (!signal.aborted && message.method !== undefined) this.onmessage?.(message);
					},
					cursor,
					this.#limit,
				);
			} catch (error) {
				if (!(error instanceof TypeError || (error instanceof McpError && error.code >= 500))) throw error;
			}
			interrupted = true;
			await cursor.wait(signal);
		}
	}

	async send(message: McpTransportMessage, options?: { readonly signal?: AbortSignal }): Promise<void> {
		if (this.#closed) throw new McpError("HTTP MCP transport is closed");
		options?.signal?.throwIfAborted();
		const deadline =
			this.#timeoutMs > 0 && message.method !== "subscriptions/listen"
				? AbortSignal.timeout(this.#timeoutMs)
				: undefined;
		const request =
			options?.signal && deadline ? AbortSignal.any([options.signal, deadline]) : (options?.signal ?? deadline);
		const signal = request ? AbortSignal.any([this.#lifetime.signal, request]) : this.#lifetime.signal;
		try {
			await raceWithAbort(this.#post(message, signal), request);
		} catch (error) {
			if (deadline?.aborted && signal.reason === deadline.reason)
				throw new McpError(`MCP HTTP request timed out after ${this.#timeoutMs}ms`, -32001);
			if (options?.signal?.aborted) return;
			throw error;
		}
	}

	async #post(message: McpTransportMessage, signal: AbortSignal): Promise<void> {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			...this.#headers,
		};
		const meta = "params" in message ? message.params?._meta : undefined;
		const modern = isRecord(meta) && meta["io.modelcontextprotocol/protocolVersion"] === MCP_STATELESS_VERSION;
		if (modern && message.id !== undefined && message.method !== undefined) {
			this.#sessionId = undefined;
			this.#protocolVersion = MCP_STATELESS_VERSION;
			Object.assign(headers, this.#routing.forRequest(message));
		} else if (this.#protocolVersion === MCP_STATELESS_VERSION && message.method === "notifications/cancelled")
			return;
		const sessionId = this.#sessionId;
		if (sessionId) headers["mcp-session-id"] = sessionId;
		if (this.#protocolVersion) headers["mcp-protocol-version"] = this.#protocolVersion;

		const response = await this.#fetch(this.#url, {
			method: "POST",
			headers,
			body: JSON.stringify(message),
			signal,
		});

		if (signal.aborted) {
			cancelStream(response.body);
			return;
		}

		if (!response.ok) {
			const checkRouting = modern && response.status === 400 && message.method === "tools/call";
			let errorText = "";
			try {
				for await (const chunk of responseChunks(response, signal)) {
					errorText += chunk;
					if (errorText.length >= (checkRouting ? 8192 : 300)) break;
				}
			} catch {
				errorText = "";
			}
			if (checkRouting && errorText.length < 8192) {
				let detail: unknown;
				try {
					detail = JSON.parse(errorText);
				} catch {
					detail = undefined;
				}
				if (
					isTransportMessage(detail) &&
					detail.id === message.id &&
					detail.method === undefined &&
					detail.error?.code === -32020
				)
					throw new HeaderMismatch();
			}
			const error = new McpError(
				`MCP HTTP request failed (${response.status}): ${errorText.slice(0, 300) || response.statusText}`,
				response.status,
			);
			if (!signal.aborted) await this.#expire(sessionId, error);
			throw error;
		}
		const nextSessionId = response.headers.get("mcp-session-id");
		if (nextSessionId && !modern) this.#sessionId = nextSessionId;
		const expectsReply = message.id !== undefined && message.method !== undefined;
		const missingReply = () => new McpError("Missing matching MCP response. Check the service before retrying.");
		if (!expectsReply || response.status === 202 || response.status === 204) {
			cancelStream(response.body);
			if (message.method === "subscriptions/listen") throw new McpError("Missing MCP event stream");
			if (expectsReply) throw missingReply();
			return;
		}

		let completed = false;
		const deliver = (reply: McpTransportMessage) => {
			if (reply.method === undefined) {
				if (reply.id !== message.id || completed) return;
				completed = true;
			}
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
		const cursor = new EventCursor();
		let current = response;
		while (!signal.aborted) {
			try {
				await readReply(current, signal, deliver, cursor, this.#limit, () => completed);
			} catch (error) {
				if (!(error instanceof TypeError) || (!cursor.lastId && message.method !== "subscriptions/listen"))
					throw error;
			}
			if (signal.aborted || completed) return;
			if (message.method === "subscriptions/listen")
				throw new InterruptedStream("MCP subscription closed without a response");
			if (!isEventStream(current)) throw missingReply();
			if (modern || !cursor.lastId)
				throw new InterruptedStream("MCP response interrupted. Check the service before retrying.");
			// Resume the response over GET. The server might already have applied the POST.
			await cursor.wait(signal);
			const resumed = await this.#events(signal, cursor);
			if (!resumed) throw new McpError("The MCP server cannot resume the tool response.");
			current = resumed;
		}
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		const lifetime = this.#lifetime;
		await this.#endSession();
		if (lifetime === this.#lifetime) this.onclose?.();
	}

	async #endSession() {
		const lifetime = this.#lifetime;
		const sessionId = this.#sessionId;
		const version = this.#protocolVersion;
		this.#routing = new RequestHeaders();
		this.#sessionId = undefined;
		this.#protocolVersion = undefined;
		lifetime.abort();
		if (sessionId) {
			try {
				const signal = AbortSignal.timeout(Math.min(this.#timeoutMs || 5_000, 5_000));
				const cleanup = this.#fetch(this.#url, {
					method: "DELETE",
					headers: {
						...this.#headers,
						"mcp-session-id": sessionId,
						...(version ? { "mcp-protocol-version": version } : {}),
					},
					signal,
				}).then((res) => {
					cancelStream(res.body);
					return res;
				});
				const res = await raceWithAbort(cleanup, signal);
				if (!res.ok && res.status !== 404 && res.status !== 405) {
					throw new McpError(`MCP session cleanup failed (${res.status})`, res.status);
				}
			} catch (error) {
				if (lifetime === this.#lifetime) notifyObserver(() => this.onerror?.(transportError(error)));
			}
		}
	}
}
