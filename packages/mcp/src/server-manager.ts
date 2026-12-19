import { notifyObserver } from "@tome/core/watch";
import type { Registry, ToolRegistration } from "@tome/agent";
import { McpClient } from "./client.ts";
import { createMcpExtension, type CreateMcpExtensionOptions } from "./mcp-extension.ts";
import type { McpPrompt, McpResource, McpToolDefinition, McpTransport } from "./mcp-messages.ts";

export type McpServerEntryOptions = Omit<CreateMcpExtensionOptions, "name"> & {
	readonly id: string;
	/** Transport instance or factory (provide a factory to enable `reconnect()`). */
	readonly transport: McpTransport | (() => McpTransport);
	readonly clientInfo?: { readonly name: string; readonly version: string };
	readonly requestTimeoutMs?: number;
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

	constructor(options: McpManagerOptions = {}) {
		if (options.registry !== undefined) this.#registry = options.registry;
		if (options.onServerReload !== undefined) this.#onServerReload = options.onServerReload;
		if (options.onError !== undefined) this.#onError = options.onError;
	}

	async addServer(options: McpServerEntryOptions): Promise<McpManagedServerStatus> {
		const id = options.id.trim();
		if (!id) throw new Error("MCP server id must be a non-empty string");
		if (this.#servers.has(id)) {
			await this.removeServer(id);
		}
		const extensionName = `mcp:${id}`;
		const transport = typeof options.transport === "function" ? options.transport() : options.transport;
		const client = new McpClient({
			transport,
			onError: (error) => this.#report(id, error),
			...(options.clientInfo === undefined ? {} : { clientInfo: options.clientInfo }),
			...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
		});

		const managed: ManagedServer = {
			id,
			extensionName,
			options,
			client,
			tools: [],
			resources: [],
			prompts: [],
			refreshing: null,
		};
		this.#servers.set(id, managed);

		if (options.autoHotReload !== false) {
			managed.unsubNotify = client.onNotification((notification) => {
				if (
					notification.method === "notifications/tools/list_changed" ||
					notification.method === "notifications/resources/list_changed" ||
					notification.method === "notifications/prompts/list_changed"
				) {
					void this.refreshServer(id).catch((err) => this.#report(id, err));
				}
			});
		}

		try {
			await client.connect();
			managed.unsubClose = client.onClose(() => {
				if (this.#servers.get(id) !== managed) return;
				managed.tools = [];
				managed.resources = [];
				managed.prompts = [];
				managed.lastError = "MCP transport closed";
				this.#registry?.uninstall(extensionName);
				this.#notifyReload(managed);
			});
			await this.refreshServer(id);
			return this.#statusOf(managed);
		} catch (error) {
			managed.lastError = error instanceof Error ? error.message : String(error);
			managed.unsubNotify?.();
			managed.unsubClose?.();
			delete managed.unsubNotify;
			delete managed.unsubClose;
			await client.close().catch((failure) => this.#report(id, failure));
			this.#report(id, error);
			throw error;
		}
	}

	async refreshServer(id: string): Promise<McpManagedServerStatus> {
		const managed = this.#servers.get(id);
		if (!managed) throw new Error(`Unknown MCP server "${id}"`);

		while (managed.refreshing) {
			await managed.refreshing.catch(() => {});
			if (this.#servers.get(id) !== managed) {
				throw new Error(`MCP server "${id}" was removed during refresh`);
			}
		}

		const run = async () => {
			const built = await createMcpExtension(managed.client, {
				...managed.options,
				name: managed.extensionName,
			});
			if (this.#servers.get(id) !== managed || !managed.client.connected)
				throw new Error(`MCP server "${id}" disconnected during refresh`);
			this.#registry?.reload([built.extension]);
			managed.tools = built.tools;
			managed.resources = built.resources;
			managed.prompts = built.prompts;
			delete managed.lastError;
			this.#notifyReload(managed);
		};

		const p = run().finally(() => {
			if (managed.refreshing === p) managed.refreshing = null;
		});
		managed.refreshing = p;
		try {
			await p;
			return this.#statusOf(managed);
		} catch (error) {
			managed.lastError = error instanceof Error ? error.message : String(error);
			throw error;
		}
	}

	async reconnect(id: string): Promise<McpManagedServerStatus> {
		const managed = this.#servers.get(id);
		if (!managed) throw new Error(`Unknown MCP server "${id}"`);
		if (typeof managed.options.transport !== "function") {
			throw new Error(`MCP server "${id}" must provide a transport factory to reconnect`);
		}
		const opts = managed.options;
		await this.removeServer(id);
		return this.addServer(opts);
	}

	async removeServer(id: string): Promise<boolean> {
		const managed = this.#servers.get(id);
		if (!managed) return false;
		this.#servers.delete(id);
		managed.unsubNotify?.();
		managed.unsubClose?.();
		this.#registry?.uninstall(managed.extensionName);
		await managed.client.close().catch((failure) => this.#report(id, failure));
		return true;
	}

	client(id: string): McpClient | undefined {
		return this.#servers.get(id)?.client;
	}

	listServers(): readonly McpManagedServerStatus[] {
		return [...this.#servers.values()].map((m) => this.#statusOf(m));
	}

	async close(): Promise<void> {
		const ids = [...this.#servers.keys()];
		await Promise.all(ids.map((id) => this.removeServer(id)));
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
