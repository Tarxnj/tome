import { notifyObserver } from "@tome/spine/observer";
import type { Extension, Registry, ToolRegistration } from "@tome/agent";
import { messageLimit } from "./message-reader.ts";
import { McpClient, type McpClientOptions } from "./client.ts";
import { createMcpExtension, type CreateMcpExtensionOptions } from "./mcp-extension.ts";
import {
	mcpTimeout,
	transportError,
	type McpPrompt,
	type McpResource,
	type McpToolDefinition,
	type McpTransport,
} from "./mcp-messages.ts";

export type McpServerEntryOptions = Omit<CreateMcpExtensionOptions, "name"> &
	Pick<
		McpClientOptions,
		| "clientInfo"
		| "clientCapabilities"
		| "requestTimeoutMs"
		| "maxCatalogBytes"
		| "protocol"
		| "inputHandlers"
		| "logLevel"
	> & {
		readonly id: string;
		/** Transport instance or factory (provide a factory to enable `reconnect()`). */
		readonly transport: McpTransport | (() => McpTransport);
		/** Automatically refresh and hot-reload on tools/resources/prompts list_changed notifications (default true). */
		readonly autoHotReload?: boolean;
	};

export type McpManagedServerStatus = {
	readonly id: string;
	readonly extensionName: string;
	readonly connected: boolean;
	readonly serverName?: string;
	readonly toolCount: number;
	readonly resourceCount: number;
	readonly promptCount: number;
	readonly lastError?: string;
};

type ManagedServer = {
	readonly id: string;
	readonly extensionName: string;
	readonly options: McpServerEntryOptions;
	readonly transport: McpTransport;
	registration?: Extension<ToolRegistration>;
	client: McpClient;
	unsubNotify?: () => void;
	unsubClose?: () => void;
	tools: readonly McpToolDefinition[];
	resources: readonly McpResource[];
	prompts: readonly McpPrompt[];
	lastError?: string;
	refreshing: Promise<void> | null;
};

export type McpManagerOptions = {
	readonly registry?: Registry<ToolRegistration>;
	readonly onServerReload?: (status: McpManagedServerStatus) => void;
	readonly onError?: (serverId: string, error: unknown) => void;
};

export class McpManager {
	readonly #registry?: Registry<ToolRegistration>;
	readonly #onServerReload?: (status: McpManagedServerStatus) => void;
	readonly #onError?: (serverId: string, error: unknown) => void;
	readonly #servers = new Map<string, ManagedServer>();
	readonly #closing = new Set<Promise<void>>();

	constructor(options: McpManagerOptions = {}) {
		if (options.registry !== undefined) this.#registry = options.registry;
		if (options.onServerReload !== undefined) this.#onServerReload = options.onServerReload;
		if (options.onError !== undefined) this.#onError = options.onError;
	}

	async addServer(options: McpServerEntryOptions): Promise<McpManagedServerStatus> {
		const id = options.id.trim();
		if (!id) throw new Error("MCP server id must be a non-empty string");
		const requestTimeoutMs = mcpTimeout(options.requestTimeoutMs);
		const maxCatalogBytes = messageLimit(options.maxCatalogBytes, "maxCatalogBytes");
		const extensionName = `mcp:${id}`;
		const current = this.#servers.get(id);
		this.#checkOwner(extensionName, current?.registration, true);
		const transport = typeof options.transport === "function" ? options.transport() : options.transport;
		let previous: Promise<void> | undefined;
		try {
			if (current) previous = this.#retire(current);
			if (this.#servers.has(id)) throw new Error(`MCP server "${id}" was replaced during removal`);
		} catch (error) {
			if (transport !== current?.transport) await this.#close(id, transport);
			throw error;
		}
		const client = new McpClient({
			transport,
			...(options.protocol && { protocol: options.protocol }),
			...(options.clientCapabilities && { clientCapabilities: options.clientCapabilities }),
			...(options.inputHandlers && { inputHandlers: options.inputHandlers }),
			...(options.logLevel && { logLevel: options.logLevel }),
			onError: (error) => this.#report(id, error),
			...(options.clientInfo === undefined ? {} : { clientInfo: options.clientInfo }),
			requestTimeoutMs,
			maxCatalogBytes,
		});

		const managed: ManagedServer = {
			id,
			extensionName,
			options,
			transport,
			client,
			tools: [],
			resources: [],
			prompts: [],
			refreshing: null,
		};
		this.#servers.set(id, managed);

		if (options.autoHotReload !== false) {
			managed.unsubNotify = client.onListChange(async () => {
				if (this.#servers.get(id) === managed) await this.refreshServer(id);
			});
		}

		try {
			if (previous) await previous;
			await client.connect();
			this.#checkConnection(managed);
			managed.unsubClose = client.onClose(() => {
				if (this.#servers.get(id) !== managed) return;
				managed.tools = [];
				managed.resources = [];
				managed.prompts = [];
				managed.lastError = "MCP transport closed";
				this.#withdraw(managed);
				this.#notifyReload(managed);
			});
			await this.refreshServer(id);
			return this.#statusOf(managed);
		} catch (error) {
			managed.lastError = transportError(error).message;
			managed.unsubNotify?.();
			managed.unsubClose?.();
			delete managed.unsubNotify;
			delete managed.unsubClose;
			await this.#close(id, client);
			this.#report(id, error);
			throw error;
		}
	}

	async refreshServer(id: string): Promise<McpManagedServerStatus> {
		const managed = this.#servers.get(id);
		if (!managed) throw new Error(`Unknown MCP server "${id}"`);

		while (managed.refreshing) {
			await managed.refreshing;
			if (this.#servers.get(id) !== managed) {
				throw new Error(`MCP server "${id}" was removed during refresh`);
			}
		}

		// Claim the refresh before calling a transport that can request another refresh synchronously.
		const completed = Promise.withResolvers<void>();
		managed.refreshing = completed.promise;
		try {
			const built = await createMcpExtension(managed.client, {
				...managed.options,
				name: managed.extensionName,
			});
			this.#checkConnection(managed);
			if (this.#registry) {
				this.#checkOwner(managed.extensionName, managed.registration);
				managed.registration = this.#registry.install(built.extension);
				// An observer may have removed this client or replaced the extension inside install().
				try {
					this.#checkConnection(managed);
					this.#checkOwner(managed.extensionName, managed.registration);
				} catch (error) {
					this.#withdraw(managed);
					throw error;
				}
			}
			managed.tools = built.tools;
			managed.resources = built.resources;
			managed.prompts = built.prompts;
			delete managed.lastError;
			this.#notifyReload(managed);
			return this.#statusOf(managed);
		} catch (error) {
			managed.lastError = transportError(error).message;
			throw error;
		} finally {
			managed.refreshing = null;
			completed.resolve();
		}
	}

	async reconnect(id: string): Promise<McpManagedServerStatus> {
		const managed = this.#servers.get(id);
		if (!managed) throw new Error(`Unknown MCP server "${id}"`);
		if (typeof managed.options.transport !== "function") {
			throw new Error(`MCP server "${id}" must provide a transport factory to reconnect`);
		}
		return this.addServer(managed.options);
	}

	async removeServer(id: string): Promise<boolean> {
		const managed = this.#servers.get(id);
		if (!managed) return false;
		await this.#retire(managed);
		return true;
	}

	#checkConnection(managed: ManagedServer) {
		if (this.#servers.get(managed.id) !== managed || !managed.client.connected)
			throw new Error(`MCP server "${managed.id}" disconnected during refresh`);
	}

	#checkOwner(name: string, registration: Extension<ToolRegistration> | undefined, reconnect = false) {
		const active = this.#registry?.snapshot().extension(name);
		if (active && active !== registration) throw new Error(`Another loader owns ${name}.`);
		if (!active && registration && !reconnect)
			throw new Error(`${name} was withdrawn. Reconnect to install it again.`);
	}

	#withdraw(managed: ManagedServer) {
		if (!managed.registration) return;
		this.#registry?.uninstall(managed.registration);
		delete managed.registration;
	}

	async #close(id: string, target: Pick<McpTransport, "close">) {
		// A withdrawn server disappears immediately. Its transport still belongs to the manager until it stops.
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#closing.add(promise);
		try {
			await target.close();
		} catch (error) {
			this.#report(id, error);
		} finally {
			this.#closing.delete(promise);
			resolve();
		}
	}

	#retire(managed: ManagedServer) {
		const { id } = managed;
		// Registry validation can reject removal. Keep the client reachable until it succeeds.
		this.#withdraw(managed);
		if (this.#servers.get(id) === managed) this.#servers.delete(id);
		managed.unsubNotify?.();
		managed.unsubClose?.();
		return this.#close(id, managed.client);
	}

	client(id: string): McpClient | undefined {
		return this.#servers.get(id)?.client;
	}

	listServers(): readonly McpManagedServerStatus[] {
		return [...this.#servers.values()].map((m) => this.#statusOf(m));
	}

	async close(): Promise<void> {
		const ids = [...this.#servers.keys()];
		const results = await Promise.allSettled([...this.#closing, ...ids.map((id) => this.removeServer(id))]);
		const failures = results.filter((result) => result.status === "rejected").map((result) => result.reason);
		if (failures.length === 1) throw failures[0];
		if (failures.length) throw new AggregateError(failures, "Could not withdraw MCP servers.");
	}

	#report(id: string, error: unknown) {
		notifyObserver(() => this.#onError?.(id, error));
	}

	#notifyReload(managed: ManagedServer) {
		notifyObserver(
			() => this.#onServerReload?.(this.#statusOf(managed)),
			(error) => this.#report(managed.id, error),
		);
	}

	#statusOf(managed: ManagedServer): McpManagedServerStatus {
		return {
			id: managed.id,
			extensionName: managed.extensionName,
			connected: managed.client.connected,
			...(managed.client.serverInfo?.name === undefined ? {} : { serverName: managed.client.serverInfo.name }),
			toolCount: managed.tools.length,
			resourceCount: managed.resources.length,
			promptCount: managed.prompts.length,
			...(managed.lastError === undefined ? {} : { lastError: managed.lastError }),
		};
	}
}
