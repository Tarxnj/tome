import * as catalog from "./catalog.ts";
import { raceWithAbort } from "@tome/spine/platform";
import { messageLimit } from "./message-reader.ts";
import { watchRequest, type McpRequestOptions } from "./progress.ts";
import { EventCursor, InterruptedStream } from "./http-stream.ts";
import { catalogName, listChanges, subscriptionFilter, type McpCatalog } from "./list-changes.ts";
import { isRecord, cloneJson } from "@tome/spine/json";
import {
	completeInteraction,
	inputCapabilities,
	SessionInputs,
	type McpInputHandlers,
	type McpInteractionOptions,
} from "./interactions.ts";
import { readServer, readDiscovery, readToolResult, readContents, readPrompt } from "./result-validation.ts";
import { notifyObserver } from "@tome/spine/observer";
import {
	type JsonRpcNotification,
	type JsonRpcRequest,
	type JsonRpcResponse,
	MCP_PROTOCOL_VERSION,
	MCP_STATELESS_VERSION,
	mcpTimeout,
	McpError,
	HeaderMismatch,
	type McpGetPromptResult,
	type McpInitializeResult,
	type McpPrompt,
	type McpPage,
	type McpPageOptions,
	type McpResourceTemplate,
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
	/** Auto starts with the session handshake, then discovers stateless peers that reject it. */
	readonly protocol?: "auto" | "session" | "stateless";
	/** Local input is never provided unless its handler is configured. */
	readonly inputHandlers?: McpInputHandlers;
	readonly logLevel?: "debug" | "info" | "notice" | "warning" | "error" | "critical" | "alert" | "emergency";
	/** Additional capabilities implemented by the caller, advertised with the handshake and stateless requests. */
	readonly clientCapabilities?: Readonly<Record<string, unknown>>;
	/** Receives failures outside the calling request, including observers and cleanup. */
	readonly onError?: (error: unknown) => void;
	readonly clientInfo?: { readonly name: string; readonly version: string };
	readonly requestTimeoutMs?: number;
	/** Cumulative response budget for automatic catalog listing. Defaults to 16 MiB per list. */
	readonly maxCatalogBytes?: number;
};

type ChangeWatch = { lifetime: AbortController; accepts?: (message: JsonRpcNotification) => boolean };

type PendingRequest = {
	readonly progress: ReturnType<typeof watchRequest>["progress"];
	readonly resolve: (result: unknown) => void;
	readonly reject: (error: Error) => void;
};

function checkAbort(signal?: AbortSignal) {
	if (signal?.aborted) throw new McpError("MCP request aborted");
}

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
	#transportClosed: Promise<void> | undefined;
	readonly #protocol: NonNullable<McpClientOptions["protocol"]>;
	readonly #handlers: McpInputHandlers;
	readonly #sessionInputs = new SessionInputs();
	readonly #logLevel: McpClientOptions["logLevel"];
	#lifetime = new AbortController();
	readonly #clientCapabilities: Readonly<Record<string, unknown>>;
	readonly #clientInfo: { readonly name: string; readonly version: string };
	readonly #requestTimeoutMs: number;
	readonly #maxCatalogBytes: number;
	readonly #pending = new Map<string | number, PendingRequest>();
	readonly #notificationListeners = new Map<(notification: JsonRpcNotification) => void, (() => void) | undefined>();
	readonly #closeListeners = new Set<() => void>();
	#nextId = 1;
	#watch: ChangeWatch | undefined;
	#session: McpInitializeResult | undefined;
	#opening = false;
	#closed = false;

	constructor(options: McpClientOptions) {
		this.#transport = options.transport;
		this.#protocol = options.protocol ?? "auto";
		this.#handlers = { ...options.inputHandlers };
		this.#logLevel = options.logLevel;
		this.#clientCapabilities = { ...inputCapabilities(this.#handlers), ...options.clientCapabilities };
		this.#onError = options.onError;
		this.#clientInfo = options.clientInfo ?? { name: "tome-mcp-client", version: "0.0.1" };
		this.#requestTimeoutMs = mcpTimeout(options.requestTimeoutMs);
		this.#maxCatalogBytes = messageLimit(options.maxCatalogBytes, "maxCatalogBytes");

		this.#transport.onmessage = (message) => this.#handleMessage(message);
		this.#transport.onerror = (error) => {
			if (!this.#pending.size) notifyObserver(() => this.#onError?.(error));
			for (const pending of [...this.#pending.values()]) {
				pending.reject(error);
			}
		};
		this.#transport.onclose = () => {
			this.#transportClosed ??= Promise.resolve();
			this.#session = undefined;
			this.#stopWatching();
			const err = new McpError("MCP transport closed");
			this.#sessionInputs.close();
			this.#lifetime.abort(err);
			for (const pending of [...this.#pending.values()]) {
				pending.reject(err);
			}
			for (const listener of [...this.#closeListeners]) {
				notifyObserver(listener, this.#onError);
			}
		};
	}

	get connected(): boolean {
		return !!this.#session && !this.#closed;
	}

	get serverInfo(): McpServerInfo | undefined {
		return this.#session?.serverInfo;
	}

	get capabilities(): McpServerCapabilities | undefined {
		return this.#session?.capabilities;
	}

	get instructions(): string | undefined {
		return this.#session?.instructions;
	}

	get protocolVersion(): string | undefined {
		return this.#session?.protocolVersion;
	}

	/** Reconcile list snapshots after a stream was interrupted with the optional second callback. */
	onNotification(listener: (notification: JsonRpcNotification) => void, onResume?: () => void): () => void {
		this.#notificationListeners.set(listener, onResume);
		this.#startWatching();
		return () => {
			this.#notificationListeners.delete(listener);
			if (!this.#notificationListeners.size) this.#stopWatching();
		};
	}

	/** Group list changes during a refresh and recheck all lists after a feed interruption. */
	onListChange(listener: (changed: ReadonlySet<McpCatalog>) => void | Promise<void>): () => void {
		let pending = new Set<McpCatalog>();
		let running = false;
		let stopped = false;
		const refresh = async () => {
			if (running) return;
			running = true;
			while (!stopped && this.connected && pending.size) {
				const changed = pending;
				pending = new Set();
				try {
					await listener(changed);
				} catch (error) {
					notifyObserver(() => this.#onError?.(error));
				}
			}
			running = false;
		};
		const off = this.onNotification(
			({ method }) => {
				const name = catalogName(method);
				if (!name) return;
				pending.add(name);
				return refresh();
			},
			() => {
				pending = new Set(["tools", "resources", "prompts"]);
				return refresh();
			},
		);
		return () => {
			stopped = true;
			off();
		};
	}

	#startWatching() {
		if (this.#watch || !this.#session || !this.#notificationListeners.size) return;
		const notifications = listChanges(this.#session.capabilities);
		const modern = this.protocolVersion === MCP_STATELESS_VERSION;
		if (!Object.keys(notifications).length || (!modern && !this.#transport.listen)) return;
		const lifetime = new AbortController();
		const signal = lifetime.signal;
		const watch: ChangeWatch = { lifetime };
		this.#watch = watch;
		const resume = () => {
			if (signal.aborted) return;
			for (const listener of this.#notificationListeners.values())
				if (listener) notifyObserver(listener, this.#onError);
		};
		const watchChanges = async () => {
			if (!modern) return this.#transport.listen?.(signal, resume);
			const reconnect = new EventCursor();
			let interrupted = false;
			while (!signal.aborted) {
				watch.accepts = subscriptionFilter(this.#nextId, notifications, interrupted ? resume : undefined);
				try {
					await this.request("subscriptions/listen", { notifications }, { signal, timeoutMs: 0 });
					return;
				} catch (error) {
					if (
						!(
							error instanceof InterruptedStream ||
							error instanceof TypeError ||
							(error instanceof McpError && error.code >= 500)
						)
					)
						throw error;
					interrupted = true;
					await reconnect.wait(signal);
				}
			}
		};
		void watchChanges()
			.catch((error) => {
				if (!signal.aborted) notifyObserver(() => this.#onError?.(error));
			})
			.finally(() => {
				if (this.#watch === watch) this.#stopWatching();
			});
	}

	#stopWatching() {
		const watch = this.#watch;
		this.#watch = undefined;
		watch?.lifetime.abort();
	}

	onClose(listener: () => void): () => void {
		this.#closeListeners.add(listener);
		return () => {
			this.#closeListeners.delete(listener);
		};
	}

	async #open(options?: { readonly signal?: AbortSignal }) {
		if (this.#protocol !== "stateless") {
			try {
				const result = readServer(
					await this.request(
						"initialize",
						{
							protocolVersion: MCP_PROTOCOL_VERSION,
							capabilities: this.#clientCapabilities,
							clientInfo: this.#clientInfo,
						},
						options,
					),
				);
				if (result.protocolVersion !== MCP_STATELESS_VERSION) return result;
				if (this.#protocol === "session") throw new McpError("Expected a session-based MCP version");
			} catch (error) {
				// Only an explicit protocol rejection can switch modes. Login, timeouts and transport failures propagate.
				if (
					this.#protocol !== "auto" ||
					!(error instanceof McpError) ||
					![-32600, -32601, -32602, -32022, 400, 404, 405].includes(error.code)
				)
					throw error;
			}
		}
		return readDiscovery(await this.request("server/discover", {}, options));
	}

	async connect(options?: { readonly signal?: AbortSignal }): Promise<McpInitializeResult> {
		if (this.#closed) throw new McpError("MCP client has been closed");
		checkAbort(options?.signal);
		if (this.#opening) throw new McpError("MCP client is already connecting");
		this.#opening = true;
		this.#stopWatching();
		this.#session = undefined;
		this.#transportClosed = undefined;
		if (this.#lifetime.signal.aborted) this.#lifetime = new AbortController();
		const deadline = new AbortController();
		const clock = watchRequest(undefined, this.#requestTimeoutMs, (ms) =>
			deadline.abort(new McpError(`MCP handshake timed out after ${ms}ms`, -32001)),
		);
		const signals = [this.#lifetime.signal, deadline.signal];
		if (options?.signal) signals.push(options.signal);
		const signal = AbortSignal.any(signals);
		try {
			await raceWithAbort(this.#transport.start({ signal }), signal);
			const result = await this.#open({ signal });

			checkAbort(options?.signal);
			if (result.protocolVersion !== MCP_STATELESS_VERSION)
				await raceWithAbort(this.notify("notifications/initialized", {}, { signal }), signal);
			checkAbort(options?.signal);
			if (this.#transportClosed) throw new McpError("MCP transport closed during initialization");
			this.#session = result;
			this.#startWatching();
			return result;
		} catch (error) {
			this.#session = undefined;
			try {
				await this.#closeTransport();
			} catch (cleanup) {
				notifyObserver(() => this.#onError?.(cleanup));
			}
			if (deadline.signal.aborted && signal.reason === deadline.signal.reason) throw signal.reason;
			checkAbort(options?.signal);
			throw error;
		} finally {
			clock.close();
			this.#opening = false;
		}
	}

	async request<R = unknown>(
		method: string,
		params?: Record<string, unknown>,
		options?: McpRequestOptions,
	): Promise<R> {
		if (this.#closed) throw new McpError("MCP client is closed");
		checkAbort(options?.signal);
		const id = this.#nextId++;
		if (options?.idleTimeoutMs || options?.onProgress) {
			params = { ...params, _meta: { ...(isRecord(params?._meta) && params._meta), progressToken: id } };
		}
		if (method === "server/discover" || this.protocolVersion === MCP_STATELESS_VERSION)
			params = {
				...params,
				_meta: {
					...(isRecord(params?._meta) && params._meta),
					"io.modelcontextprotocol/protocolVersion": MCP_STATELESS_VERSION,
					"io.modelcontextprotocol/clientInfo": this.#clientInfo,
					"io.modelcontextprotocol/clientCapabilities": this.#clientCapabilities,
					...(this.#logLevel && { "io.modelcontextprotocol/logLevel": this.#logLevel }),
				},
			};
		const payload: JsonRpcRequest = {
			jsonrpc: "2.0",
			id,
			method,
			...(params === undefined ? {} : { params }),
		};

		const timeoutMs = mcpTimeout(options?.timeoutMs ?? this.#requestTimeoutMs);
		return new Promise<R>((resolve, reject) => {
			let settled = false;
			const request = new AbortController();
			const signal = options?.signal;
			const finish = (...[err, value]: [Error] | [undefined, R]) => {
				if (settled) return;
				settled = true;
				clock.close();
				signal?.removeEventListener("abort", onAbort);
				this.#pending.delete(id);
				if (err) reject(err);
				else resolve(value);
			};
			const cancel = (error: McpError, reason: string) => {
				finish(error);
				request.abort(error);
				if (method === "initialize") return;
				const session = this.#lifetime.signal;
				notifyObserver(
					() => this.notify("notifications/cancelled", { requestId: id, reason }),
					(failure) => {
						if (session.aborted && failure instanceof Error && failure.name === "AbortError") return;
						this.#onError?.(failure);
					},
				);
			};
			const onAbort = () => cancel(new McpError(`MCP request "${method}" aborted`, -32002), "Aborted");
			const clock = watchRequest(
				options,
				timeoutMs,
				(ms) => cancel(new McpError(`MCP request "${method}" timed out after ${ms}ms`, -32001), "Timed out"),
				this.#onError,
			);
			signal?.addEventListener("abort", onAbort, { once: true });

			this.#pending.set(id, {
				progress: clock.progress,
				resolve: (v) => finish(undefined, v as R),
				reject: (e) => finish(e),
			});

			notifyObserver(
				() => this.#transport.send(payload, { signal: AbortSignal.any([this.#lifetime.signal, request.signal]) }),
				(error) => finish(error instanceof Error ? error : new McpError(String(error))),
			);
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
		if (this.protocolVersion === MCP_STATELESS_VERSION)
			readDiscovery(await this.request("server/discover", {}, options));
		else await this.request("ping", {}, options);
	}

	async listTools(options?: { readonly signal?: AbortSignal }): Promise<readonly McpToolDefinition[]> {
		const tools = await catalog.collect(this, catalog.tools, this.#maxCatalogBytes, options);
		if (this.protocolVersion === MCP_STATELESS_VERSION && this.#transport.bindTools)
			return this.#transport.bindTools(tools, (error) => notifyObserver(() => this.#onError?.(error)));
		return tools;
	}

	async #interact(
		method: "tools/call" | "resources/read" | "prompts/get",
		params: Record<string, unknown>,
		options?: McpInteractionOptions,
	) {
		if (this.protocolVersion !== MCP_STATELESS_VERSION) return this.request(method, params, options);
		const timeoutMs = mcpTimeout(options?.timeoutMs ?? this.#requestTimeoutMs);
		const deadline = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
		const signals = [this.#lifetime.signal];
		if (deadline) signals.push(deadline);
		if (options?.signal) signals.push(options.signal);
		const signal = AbortSignal.any(signals);
		let refreshed = false;
		const initial = cloneJson(params);
		try {
			return await completeInteraction({
				handlers: this.#handlers,
				signal,
				extensions: options?.extensionResults,
				clientExtensions: this.#clientCapabilities.extensions,
				serverExtensions: this.#session?.capabilities.extensions,
				send: async (fields) => {
					const call = () => this.request(method, { ...initial, ...fields }, { ...options, signal, timeoutMs: 0 });
					try {
						return await call();
					} catch (error) {
						if (!(error instanceof HeaderMismatch) || refreshed || method !== "tools/call") throw error;
						refreshed = true;
						const available = await this.listTools({ signal });
						if (!available.some((tool) => tool.name === initial.name)) throw error;
						return call();
					}
				},
			});
		} catch (error) {
			if (deadline?.aborted && signal.reason === deadline.reason)
				throw new McpError(`MCP request "${method}" timed out after ${timeoutMs}ms`, -32001);
			if (options?.signal?.aborted) throw new McpError(`MCP request "${method}" aborted`, -32002);
			throw error;
		}
	}

	async callTool(
		name: string,
		args: Record<string, unknown> = {},
		options?: McpInteractionOptions,
	): Promise<McpToolCallResult> {
		return readToolResult(await this.#interact("tools/call", { name, arguments: args }, options));
	}

	async listResources(options?: { readonly signal?: AbortSignal }): Promise<readonly McpResource[]> {
		return catalog.collect(this, catalog.resources, this.#maxCatalogBytes, options);
	}

	listResourcesPage(options?: McpPageOptions): Promise<McpPage<McpResource>> {
		return catalog.page(this, catalog.resources, options);
	}

	listResourceTemplates(options?: { readonly signal?: AbortSignal }): Promise<readonly McpResourceTemplate[]> {
		return catalog.collect(this, catalog.templates, this.#maxCatalogBytes, options);
	}

	listResourceTemplatesPage(options?: McpPageOptions): Promise<McpPage<McpResourceTemplate>> {
		return catalog.page(this, catalog.templates, options);
	}

	async listResourceCatalog(options?: { readonly signal?: AbortSignal }): Promise<{
		resources: readonly McpResource[];
		resourceTemplates: readonly McpResourceTemplate[];
	}> {
		const [resources, resourceTemplates] = await Promise.all([
			this.listResources(options).catch(catalog.optionalCatalog),
			this.listResourceTemplates(options).catch(catalog.optionalCatalog),
		]);
		return { resources, resourceTemplates };
	}

	async readResource(uri: string, options?: McpInteractionOptions): Promise<readonly McpResourceContent[]> {
		return readContents(await this.#interact("resources/read", { uri }, options));
	}

	async listPrompts(options?: { readonly signal?: AbortSignal }): Promise<readonly McpPrompt[]> {
		return catalog.collect(this, catalog.prompts, this.#maxCatalogBytes, options);
	}

	async getPrompt(
		name: string,
		args?: Readonly<Record<string, string>>,
		options?: McpInteractionOptions,
	): Promise<McpGetPromptResult> {
		return readPrompt(
			await this.#interact("prompts/get", args === undefined ? { name } : { name, arguments: args }, options),
		);
	}

	async close(): Promise<void> {
		if (this.#closed) return this.#closeTransport();
		this.#closed = true;
		this.#stopWatching();
		this.#session = undefined;
		const err = new McpError("MCP client closed");
		this.#sessionInputs.close();
		this.#lifetime.abort(err);
		for (const pending of [...this.#pending.values()]) {
			pending.reject(err);
		}
		await this.#closeTransport();
	}

	#closeTransport(): Promise<void> {
		if (this.#transportClosed) return this.#transportClosed;
		const closing = Promise.resolve().then(() => this.#transport.close());
		// The initiator reports any cleanup error. Other callers only wait for it to finish.
		this.#transportClosed = closing.catch(() => undefined);
		return closing;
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
			if (this.connected && message.method !== "ping" && this.protocolVersion !== MCP_STATELESS_VERSION) {
				notifyObserver(
					() => this.#sessionInputs.reply(message, this.#handlers, (reply) => this.#transport.send(reply)),
					this.#onError,
				);
				return;
			}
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
			if (
				message.method === "notifications/progress" &&
				message.params &&
				typeof message.params.progressToken === "number"
			)
				this.#pending.get(message.params.progressToken)?.progress?.(message.params);
			if (message.method === "notifications/cancelled") this.#sessionInputs.cancel(message.params?.requestId);
			if (this.#watch?.accepts && !this.#watch.accepts(message)) return;
			for (const listener of [...this.#notificationListeners.keys()]) {
				notifyObserver(() => listener(message), this.#onError);
			}
		}
	}
}
