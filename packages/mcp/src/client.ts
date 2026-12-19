import { isRecord } from "@tome/core/json";
import {
	isTool,
	isResource,
	isPrompt,
	readServer,
	readToolResult,
	readContents,
	readPrompt,
} from "./result-validation.ts";
import { notifyObserver } from "@tome/core/watch";
import {
	type JsonRpcNotification,
	type JsonRpcRequest,
	type JsonRpcResponse,
	MCP_PROTOCOL_VERSION,
	McpError,
	type McpGetPromptResult,
	type McpInitializeResult,
	type McpPrompt,
	type McpResource,
	type McpResourceContent,
	type McpServerCapabilities,
	type McpServerInfo,
	type McpToolCallResult,
	type McpToolDefinition,
	type McpTransport,
	type McpTransportMessage,
} from "./mcp-messages.ts";

export type McpClientOptions = {
	readonly transport: McpTransport;
	/** Receives failures outside the calling request, including observers and cleanup. */
	readonly onError?: (error: unknown) => void;
	readonly clientInfo?: { readonly name: string; readonly version: string };
	readonly requestTimeoutMs?: number;
};

type PendingRequest = {
	readonly resolve: (result: unknown) => void;
	readonly reject: (error: Error) => void;
};

function isRequest(message: McpTransportMessage): message is JsonRpcRequest {
	return "id" in message && message.id !== undefined && "method" in message && typeof message.method === "string";
}

function isResponse(message: McpTransportMessage): message is JsonRpcResponse {
	return "id" in message && message.id !== undefined && !("method" in message && message.method !== undefined);
}

function isNotification(message: McpTransportMessage): message is JsonRpcNotification {
	return !("id" in message && message.id !== undefined) && "method" in message && typeof message.method === "string";
}

export class McpClient {
	readonly #transport: McpTransport;
	readonly #onError: McpClientOptions["onError"];
	#transportClosed = false;
	readonly #clientInfo: { readonly name: string; readonly version: string };
	readonly #requestTimeoutMs: number;
	readonly #pending = new Map<string | number, PendingRequest>();
	readonly #notificationListeners = new Set<(notification: JsonRpcNotification) => void>();
	readonly #closeListeners = new Set<() => void>();
	#nextId = 1;
	#connected = false;
	#closed = false;
	#serverInfo?: McpServerInfo;
	#capabilities?: McpServerCapabilities;
	#instructions: string | undefined;
	#protocolVersion?: string;

	constructor(options: McpClientOptions) {
		this.#transport = options.transport;
		this.#onError = options.onError;
		this.#clientInfo = options.clientInfo ?? { name: "tome-mcp-client", version: "0.0.1" };
		this.#requestTimeoutMs = options.requestTimeoutMs ?? 60_000;

		this.#transport.onmessage = (message) => this.#handleMessage(message);
		this.#transport.onerror = (error) => {
			if (!this.#pending.size) notifyObserver(() => this.#onError?.(error));
			for (const pending of [...this.#pending.values()]) {
				pending.reject(error);
			}
		};
		this.#transport.onclose = () => {
			this.#connected = false;
			const err = new McpError("MCP transport closed");
			for (const pending of [...this.#pending.values()]) {
				pending.reject(err);
			}
			for (const listener of [...this.#closeListeners]) {
				notifyObserver(listener, this.#onError);
			}
		};
	}

	get connected(): boolean {
		return this.#connected && !this.#closed;
	}

	get serverInfo(): McpServerInfo | undefined {
		return this.#serverInfo;
	}

	get capabilities(): McpServerCapabilities | undefined {
		return this.#capabilities;
	}

	get instructions(): string | undefined {
		return this.#instructions;
	}

	get protocolVersion(): string | undefined {
		return this.#protocolVersion;
	}

	onNotification(listener: (notification: JsonRpcNotification) => void): () => void {
		this.#notificationListeners.add(listener);
		return () => {
			this.#notificationListeners.delete(listener);
		};
	}

	onClose(listener: () => void): () => void {
		this.#closeListeners.add(listener);
		return () => {
			this.#closeListeners.delete(listener);
		};
	}

	async connect(options?: { readonly signal?: AbortSignal }): Promise<McpInitializeResult> {
		if (this.#closed) throw new McpError("MCP client has been closed");
		this.#transportClosed = false;
		try {
			await this.#transport.start();
			const result = readServer(
				await this.request(
					"initialize",
					{
						protocolVersion: MCP_PROTOCOL_VERSION,
						capabilities: {},
						clientInfo: this.#clientInfo,
					},
					options,
				),
			);

			this.#protocolVersion = result.protocolVersion;
			this.#serverInfo = result.serverInfo;
			this.#capabilities = result.capabilities;
			this.#instructions = result.instructions;

			await this.notify("notifications/initialized", {}, options);
			this.#connected = true;
			return result;
		} catch (error) {
			this.#connected = false;
			try {
				await this.#closeTransport();
			} catch (cleanup) {
				notifyObserver(() => this.#onError?.(cleanup));
			}
			throw error;
		}
	}

	async request<R = unknown>(
		method: string,
		params?: Record<string, unknown>,
		options?: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
	): Promise<R> {
		if (this.#closed) throw new McpError("MCP client is closed");
		if (options?.signal?.aborted) {
			throw new McpError("MCP request aborted");
		}
		const id = this.#nextId++;
		const payload: JsonRpcRequest = {
			jsonrpc: "2.0",
			id,
			method,
			...(params === undefined ? {} : { params }),
		};

		const timeoutMs = options?.timeoutMs ?? this.#requestTimeoutMs;
		return new Promise<R>((resolve, reject) => {
			let settled = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			let cleanupAbort: (() => void) | undefined;
			const finish = (...[err, value]: [Error] | [undefined, R]) => {
				if (settled) return;
				settled = true;
				if (timer !== undefined) clearTimeout(timer);
				cleanupAbort?.();
				this.#pending.delete(id);
				if (err) reject(err);
				else resolve(value);
			};

			timer =
				timeoutMs > 0
					? setTimeout(() => {
							finish(new McpError(`MCP request "${method}" timed out after ${timeoutMs}ms`, -32001));
						}, timeoutMs)
					: undefined;
			timer?.unref?.();

			const signal = options?.signal;
			if (signal) {
				const onAbort = () => {
					notifyObserver(
						() => this.notify("notifications/cancelled", { requestId: id, reason: "Aborted" }),
						this.#onError,
					);
					finish(new McpError(`MCP request "${method}" aborted`, -32002));
				};
				signal.addEventListener("abort", onAbort, { once: true });
				cleanupAbort = () => signal.removeEventListener("abort", onAbort);
			}

			this.#pending.set(id, {
				resolve: (v) => finish(undefined, v as R),
				reject: (e) => finish(e),
			});

			void this.#transport.send(payload, options).catch((error) => {
				finish(error instanceof Error ? error : new McpError(String(error)));
			});
		});
	}

	async notify(
		method: string,
		params?: Record<string, unknown>,
		options?: { readonly signal?: AbortSignal },
	): Promise<void> {
		if (this.#closed) return;
		const payload: JsonRpcNotification = {
			jsonrpc: "2.0",
			method,
			...(params === undefined ? {} : { params }),
		};
		await this.#transport.send(payload, options);
	}

	async ping(options?: { readonly signal?: AbortSignal }): Promise<void> {
		await this.request("ping", {}, options);
	}

	async #paginate<Item>(
		method: string,
		field: string,
		matches: (value: unknown) => value is Item,
		options?: { readonly signal?: AbortSignal },
	): Promise<readonly Item[]> {
		const out: Item[] = [];
		let cursor: string | undefined;
		const seenCursors = new Set<string>();
		for (;;) {
			const page = await this.request(method, cursor === undefined ? {} : { cursor }, options);
			const items = isRecord(page) ? page[field] : undefined;
			if (
				!isRecord(page) ||
				!Array.isArray(items) ||
				!items.every(matches) ||
				(page.nextCursor !== undefined && typeof page.nextCursor !== "string")
			)
				throw new McpError(`Invalid MCP ${method} result`);
			for (const item of items) out.push(item);
			const nextCursor = page.nextCursor;
			if (!nextCursor || seenCursors.has(nextCursor)) break;
			seenCursors.add(nextCursor);
			cursor = nextCursor;
		}
		return out;
	}

	async listTools(options?: { readonly signal?: AbortSignal }): Promise<readonly McpToolDefinition[]> {
		return this.#paginate("tools/list", "tools", isTool, options);
	}

	async callTool(
		name: string,
		args: Record<string, unknown> = {},
		options?: { readonly signal?: AbortSignal },
	): Promise<McpToolCallResult> {
		return readToolResult(await this.request("tools/call", { name, arguments: args }, options));
	}

	async listResources(options?: { readonly signal?: AbortSignal }): Promise<readonly McpResource[]> {
		return this.#paginate("resources/list", "resources", isResource, options);
	}

	async readResource(
		uri: string,
		options?: { readonly signal?: AbortSignal },
	): Promise<readonly McpResourceContent[]> {
		return readContents(await this.request("resources/read", { uri }, options));
	}

	async listPrompts(options?: { readonly signal?: AbortSignal }): Promise<readonly McpPrompt[]> {
		return this.#paginate("prompts/list", "prompts", isPrompt, options);
	}

	async getPrompt(
		name: string,
		args?: Readonly<Record<string, string>>,
		options?: { readonly signal?: AbortSignal },
	): Promise<McpGetPromptResult> {
		return readPrompt(
			await this.request("prompts/get", args === undefined ? { name } : { name, arguments: args }, options),
		);
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		this.#connected = false;
		const err = new McpError("MCP client closed");
		for (const pending of [...this.#pending.values()]) {
			pending.reject(err);
		}
		await this.#closeTransport();
	}

	async #closeTransport(): Promise<void> {
		if (this.#transportClosed) return;
		this.#transportClosed = true;
		await this.#transport.close();
	}

	#handleMessage(message: McpTransportMessage): void {
		if (isResponse(message)) {
			const pending = this.#pending.get(message.id);
			if (!pending) return;
			if (message.error) {
				pending.reject(new McpError(message.error.message, message.error.code, message.error.data));
			} else {
				pending.resolve(message.result);
			}
			return;
		}
		if (isRequest(message)) {
			const reply: JsonRpcResponse =
				message.method === "ping"
					? { jsonrpc: "2.0", id: message.id, result: {} }
					: {
							jsonrpc: "2.0",
							id: message.id,
							error: { code: -32601, message: `Method not found: ${message.method}` },
						};
			notifyObserver(() => this.#transport.send(reply), this.#onError);
			return;
		}
		if (isNotification(message)) {
			for (const listener of [...this.#notificationListeners]) {
				notifyObserver(() => listener(message), this.#onError);
			}
		}
	}
}
