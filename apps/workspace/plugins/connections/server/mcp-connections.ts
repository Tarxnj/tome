import { isRecord } from "@tome/core/json";
import { appVersion } from "../../../src/app-paths.js";
import {
	defineExtension,
	defineTool,
	type Extension,
	type ToolExecutionApi,
	type ToolPark,
	type ToolRegistration,
} from "@tome/agent";
import { notifyObserver } from "@tome/core/watch";
import { McpClient, HttpMcpTransport, mcpToolBindings } from "@tome/mcp/client";
import { LocalMcpTransport } from "./local-transport.js";
import {
	readSchema,
	GMAIL_READ_SCOPE,
	googleAppScope,
	type CreateMcpServerInput,
	type McpServerConfig,
	type McpEndpoint,
} from "@tome/shared";
import { type Static, Type } from "typebox";
import { GoogleWorkspaceAuth, googleSettings } from "./google-auth.js";
import { AppSignInRequired, McpOAuth, accountSchema } from "./oauth.js";
import {
	callGoogleTool,
	GOOGLE_MCP_VERSION,
	googleCheckpoint,
	type GoogleCheckpoint,
	grantedGoogleTool,
	listGoogleTools,
} from "./google-tools.js";
import type { TomeDb } from "../../../src/storage/database.js";
import type { SecretBox } from "../../../src/security.js";

interface McpConnection {
	id: string;
	slug: string;
	name: string;
	status: "connecting" | "connected" | "error";
	lastError: string | null;
	bindings: Awaited<ReturnType<typeof mcpToolBindings>>;
	client: McpClient;
	googleWorkspace: boolean;
}

type ToolSource = Pick<McpConnection, "id" | "slug" | "name" | "bindings" | "googleWorkspace">;

export type ConnectedCall = {
	serverId: string;
	toolName: string;
	args: Record<string, unknown>;
	answer?: Parameters<typeof callGoogleTool>[4];
};
export interface ConnectedApps {
	sources: readonly ToolSource[];
	invoke(request: ConnectedCall, signal?: AbortSignal): ReturnType<typeof callGoogleTool>;
}

type ConfirmGoogleTool = (
	api: ToolExecutionApi,
	tool: string,
	args: Record<string, unknown>,
	form: GoogleCheckpoint,
) => Promise<boolean | Extract<ToolPark<GoogleCheckpoint>, { kind: "sleep" }>>;

const RPC_TIMEOUT_MS = 25_000;
const environment = Type.Record(Type.String(), Type.String());
function endpointFields(endpoint: McpEndpoint): McpEndpoint {
	return endpoint.transport === "http"
		? { transport: endpoint.transport, url: endpoint.url, command: null }
		: { transport: endpoint.transport, command: endpoint.command, url: null };
}

const remoteSettings = Type.Object({
	bearer: Type.Optional(Type.Object({ token: Type.String() })),
	remoteOAuth: Type.Optional(Type.Union([accountSchema, Type.Null()])),
	...googleSettings.properties,
});

function slugifyServer(name: string): string {
	return (
		name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "_")
			.replace(/^_+|_+$/g, "")
			.slice(0, 32) || "app"
	);
}

/** Manages the workspace’s connections to MCP servers and their tools. */
export class McpManager {
	readonly google: GoogleWorkspaceAuth;
	readonly oauth: McpOAuth;
	readonly #db: TomeDb;
	readonly #secrets: SecretBox;
	readonly #remote: ConnectedApps | undefined;
	readonly #connections = new Map<string, McpConnection>();
	readonly #inFlightConnects = new Map<string, Promise<void>>();
	#onToolsChanged: () => void = () => {};

	constructor(options: { db: TomeDb; secrets: SecretBox; onToolsChanged?: () => void; remote?: ConnectedApps }) {
		this.#db = options.db;
		this.#remote = options.remote;
		this.google = new GoogleWorkspaceAuth(options.db, options.secrets);
		this.oauth = new McpOAuth(options.db, options.secrets);
		this.#secrets = options.secrets;
		if (options.onToolsChanged) this.#onToolsChanged = options.onToolsChanged;
	}

	setOnToolsChanged(listener: () => void): void {
		this.#onToolsChanged = listener;
	}

	#notifyToolsChanged() {
		notifyObserver(this.#onToolsChanged, () =>
			process.emitWarning("Could not notify the workspace about changed tools."),
		);
	}

	async #tryConnect(id: string) {
		try {
			await this.connect(id);
		} catch {
			process.emitWarning("Could not start a connected app. Check Apps for details.");
		}
	}

	async init(): Promise<void> {
		const configs = await this.#db.listMcpServersRaw();
		for (const cfg of configs) {
			if (cfg.enabled) {
				await this.#tryConnect(cfg.id);
			}
		}
	}

	async listServers(): Promise<McpServerConfig[]> {
		const rows = await this.#db.listMcpServersRaw();
		return rows.map((row) => {
			let envKeys: Record<string, string> = {};
			let credentials: Static<typeof remoteSettings> = {};
			let credentialError: string | undefined;
			if (row.envEnc) {
				try {
					const raw: unknown = JSON.parse(this.#secrets.decrypt(row.envEnc));
					if (row.transport === "http") credentials = readSchema(remoteSettings, raw);
					else envKeys = Object.fromEntries(Object.keys(readSchema(environment, raw)).map((k) => [k, "••••••"]));
				} catch {
					credentialError = "Cannot read saved credentials. Restore the original key or reconnect this app.";
				}
			}
			const conn = credentialError ? undefined : this.#connections.get(row.id);
			const status = conn?.status === "connecting" ? "disconnected" : (conn?.status ?? "disconnected");
			return {
				id: row.id,
				slug: row.slug,
				name: row.name,
				...endpointFields(row),
				args: row.args,
				env: envKeys,
				googleSignIn: Boolean(credentials.google),
				browserSignIn: "remoteOAuth" in credentials,
				...(credentials.gmailCompose ? { gmailCompose: true } : {}),
				enabled: row.enabled,
				agentIds: row.agentIds,
				tools: conn?.bindings.map(({ tool: t }) => ({ name: t.name, description: t.description ?? "" })) ?? [],
				status: credentialError ? "error" : status,
				lastError: credentialError ?? conn?.lastError ?? null,
				createdAt: row.createdAt,
				updatedAt: row.updatedAt,
			};
		});
	}

	async addServer(input: CreateMcpServerInput): Promise<McpServerConfig> {
		if (input.browserSignIn && (input.transport !== "http" || input.bearerToken || googleAppScope(input.url)))
			throw new Error("Choose one sign-in method for an HTTP connection.");
		if (
			input.gmailCompose &&
			(input.transport !== "http" || googleAppScope(input.url) !== GMAIL_READ_SCOPE || input.bearerToken)
		) {
			throw new Error("Draft and send access requires a Gmail connection using Google sign-in.");
		}
		const existing = await this.#db.listMcpServersRaw();
		const baseSlug = slugifyServer(input.name);
		let slug = baseSlug;
		let counter = 2;
		while (existing.some((row) => row.slug === slug)) {
			slug = `${baseSlug}_${counter++}`;
		}
		const credential =
			input.transport === "http"
				? input.bearerToken
					? { bearer: { token: input.bearerToken } }
					: googleAppScope(input.url)
						? { google: {}, ...(input.gmailCompose ? { gmailCompose: true } : {}) }
						: input.browserSignIn
							? { remoteOAuth: null }
							: null
				: Object.keys(input.env).length
					? input.env
					: null;
		const envEnc = credential ? this.#secrets.encrypt(JSON.stringify(credential)) : null;
		const created = await this.#db.createMcpServer({
			slug,
			name: input.name.trim(),
			...endpointFields(input),
			args: input.args,
			envEnc,
			agentIds: input.agentIds,
		});
		await this.#tryConnect(created.id);
		const all = await this.listServers();
		return all.find((s) => s.id === created.id) ?? created;
	}

	async updateServer(
		id: string,
		patch: { enabled?: boolean; agentIds?: string[] },
	): Promise<McpServerConfig | undefined> {
		const updated = await this.#db.updateMcpServer(id, patch);
		if (!updated) return undefined;
		if (patch.enabled === false) {
			this.google.cancel(id);
			this.oauth.cancel(id);
			await this.disconnect(id);
		} else if (patch.enabled === true) {
			await this.#tryConnect(id);
		}
		this.#notifyToolsChanged();
		const all = await this.listServers();
		return all.find((s) => s.id === id);
	}

	async removeServer(id: string): Promise<boolean> {
		this.google.cancel(id);
		this.oauth.cancel(id);
		await this.disconnect(id);
		const removed = await this.#db.deleteMcpServer(id);
		this.#notifyToolsChanged();
		return removed;
	}

	connect(id: string): Promise<void> {
		const existing = this.#inFlightConnects.get(id);
		if (existing) return existing;
		const promise = this.#connectInner(id).finally(() => {
			if (this.#inFlightConnects.get(id) === promise) {
				this.#inFlightConnects.delete(id);
			}
		});
		this.#inFlightConnects.set(id, promise);
		return promise;
	}

	async #connectInner(id: string): Promise<void> {
		await this.disconnect(id);
		const cfg = (await this.#db.listMcpServersRaw()).find((row) => row.id === id);
		if (!cfg) throw new Error("MCP app not found.");
		if (!cfg.enabled) return;
		const raw: unknown = cfg.envEnc ? JSON.parse(this.#secrets.decrypt(cfg.envEnc)) : {};
		const settings = readSchema(remoteSettings, cfg.transport === "http" ? raw : {});
		const googleWorkspace = cfg.transport === "http" && Boolean(googleAppScope(cfg.url));
		if (cfg.transport === "http" && settings.remoteOAuth === null) return;
		if (googleWorkspace && settings.google && !settings.google.access_token && !settings.google.refresh_token) return;
		const transport =
			cfg.transport === "stdio"
				? new LocalMcpTransport(cfg.command, cfg.args, readSchema(environment, raw))
				: new HttpMcpTransport({
						url: cfg.url,
						...(googleWorkspace ? { headers: { "mcp-protocol-version": GOOGLE_MCP_VERSION } } : {}),
						timeoutMs: RPC_TIMEOUT_MS,
						fetch: async (url, init) => {
							const bearer =
								googleWorkspace && settings.google
									? await this.google.token(id)
									: settings.remoteOAuth
										? await this.oauth.token(id).catch((error: unknown) => {
												if (error instanceof AppSignInRequired) failed(error);
												throw error;
											})
										: settings.bearer?.token;
							const headers = new Headers(init?.headers);
							if (bearer && new URL(String(url)).origin !== new URL(cfg.url).origin)
								throw new Error("The MCP credential belongs to a different origin.");
							if (bearer) headers.set("authorization", `Bearer ${bearer}`);
							const response = await fetch(url, { ...init, headers, ...(bearer ? { redirect: "error" } : {}) });
							if (response.status === 401 && settings.remoteOAuth)
								failed(new Error("The service rejected this grant. Sign in again from Apps."));
							return response;
						},
					});
		const client = new McpClient({
			clientInfo: { name: "Agent", version: appVersion },
			onError: () => process.emitWarning("A background operation for a connected app failed."),
			requestTimeoutMs: RPC_TIMEOUT_MS,
			transport,
		});
		const conn: McpConnection = {
			id,
			slug: cfg.slug,
			name: cfg.name,
			status: "connecting",
			lastError: null,
			bindings: [],
			client,
			googleWorkspace,
		};
		this.#connections.set(id, conn);
		const refresh = async () => {
			const tools = googleWorkspace ? await listGoogleTools(client) : await client.listTools();
			if (this.#connections.get(id) !== conn) return;
			const allowed = tools.filter(
				(t) =>
					typeof t?.name === "string" &&
					t.name.length > 0 &&
					(!googleWorkspace || !settings.google || grantedGoogleTool(t, settings.gmailCompose === true)),
			);
			const bindings = await mcpToolBindings(`mcp__${conn.slug}__`, allowed, googleWorkspace ? "auto" : "unsafe");
			if (this.#connections.get(id) !== conn) return;
			conn.bindings = bindings;
			conn.status = "connected";
			conn.lastError = null;
			this.#notifyToolsChanged();
		};
		const failed = (error: unknown) => {
			if (this.#connections.get(id) !== conn) return;
			conn.status = "error";
			conn.bindings = [];
			conn.lastError =
				(transport instanceof LocalMcpTransport && transport.lastError) ||
				(error instanceof Error ? error.message : String(error));
			this.#notifyToolsChanged();
		};
		try {
			if (googleWorkspace) {
				await transport.start();
				await client.request("server/discover", {});
			} else {
				await client.connect();
			}
			let pendingRefresh = Promise.resolve();
			const update = () => {
				pendingRefresh = pendingRefresh.then(refresh, refresh);
				return pendingRefresh;
			};
			client.onNotification((message) => {
				if (message.method === "notifications/tools/list_changed") void update().catch(failed);
			});
			client.onClose(() => {
				if (conn.status !== "error") failed(new Error("MCP server disconnected."));
			});
			await update();
		} catch (error) {
			failed(error);
			await client.close();
		}
	}

	async disconnect(id: string) {
		const conn = this.#connections.get(id);
		this.#connections.delete(id);
		if (conn) await conn.client.close();
	}

	async callTool(
		serverId: string,
		toolName: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<{ text: string; isError: boolean }> {
		const conn = this.#connections.get(serverId);
		if (conn?.status !== "connected") {
			throw new Error("Connected app is unavailable. Reconnect it in Apps.");
		}
		if (!conn.bindings.some(({ tool }) => tool.name === toolName)) {
			throw new Error(
				conn.googleWorkspace
					? "The Google connection does not grant this tool."
					: "This tool is no longer available in the connected app.",
			);
		}
		if (conn.googleWorkspace) {
			const result = await callGoogleTool(conn.client, toolName, args, signal);
			if (result.kind === "confirmation") throw new Error("Google requires your confirmation in the chat.");
			return result;
		}
		const resp = await conn.client.callTool(toolName, args, { ...(signal !== undefined && { signal }) });
		const text = (resp?.content ?? [])
			.map((block) => (block.type === "text" ? block.text : JSON.stringify(block)))
			.join("\n")
			.trim();
		return {
			text: text || "(no output)",
			isError: Boolean(resp?.isError),
		};
	}

	get sources(): readonly ToolSource[] {
		return (
			this.#remote?.sources ??
			[...this.#connections.values()]
				.filter((c) => c.status === "connected" && c.bindings.length > 0)
				.map(({ id, slug, name, bindings, googleWorkspace }) => ({ id, slug, name, bindings, googleWorkspace }))
		);
	}

	async invoke(request: ConnectedCall, signal?: AbortSignal): ReturnType<typeof callGoogleTool> {
		if (this.#remote) return this.#remote.invoke(request, signal);
		const { serverId, toolName, args, answer } = request;
		const current = this.#connections.get(serverId);
		if (current?.googleWorkspace) {
			if (current.status !== "connected" || !current.bindings.some(({ tool }) => tool.name === toolName))
				throw new Error("This Google tool is no longer connected.");
			return callGoogleTool(current.client, toolName, args, signal, answer);
		}
		if (answer) throw new Error("The Google connection changed during approval.");
		return { kind: "complete", ...(await this.callTool(serverId, toolName, args, signal)) };
	}

	buildExtensions(confirmGoogle: ConfirmGoogleTool): Extension<ToolRegistration>[] {
		const extensions: Extension<ToolRegistration>[] = [];
		const sortedConnections = [...this.sources].sort((a, b) => a.slug.localeCompare(b.slug));

		for (const conn of sortedConnections) {
			const sortedTools = conn.bindings.toSorted((a, b) => a.tool.name.localeCompare(b.tool.name));
			const registrations: ToolRegistration[] = sortedTools.map(({ tool, ...binding }) => {
				return defineTool({
					...binding,
					description: `[${conn.name}] ${tool.description || tool.name}`,
					execute: async (args, api) => {
						if (!isRecord(args)) throw new TypeError("Connected tool arguments must be an object.");
						const result = conn.googleWorkspace
							? await this.#runGoogleTool(conn, binding.name, tool.name, args, api, confirmGoogle)
							: await this.invoke({ serverId: conn.id, toolName: tool.name, args }, api.signal);
						if ("kind" in result && result.kind === "confirmation")
							throw new Error("The connected tool requires confirmation.");
						if (!("text" in result)) return result;
						return {
							output: [{ type: "text", text: result.text }],
							isError: result.isError,
							details: { server: conn.name, tool: tool.name },
						};
					},
				});
			});
			extensions.push(
				defineExtension({
					name: `tome-mcp-${conn.id}`,
					namespace: { name: `mcp__${conn.slug}`, description: conn.name },
					tools: registrations,
				}),
			);
		}
		return extensions;
	}

	async #runGoogleTool(
		conn: ToolSource,
		fullName: string,
		toolName: string,
		args: Record<string, unknown>,
		api: ToolExecutionApi,
		confirm: ConfirmGoogleTool,
	) {
		const request = { serverId: conn.id, toolName, args };
		let form: GoogleCheckpoint;
		if (api.checkpoint === undefined) {
			const initial = await this.invoke(request, api.signal);
			if (initial.kind === "complete") return initial;
			form = { serverId: conn.id, requestState: initial.requestState, prompt: initial.prompt };
		} else {
			form = readSchema(googleCheckpoint, api.checkpoint);
			if (form.serverId !== conn.id) throw new Error("The Google connection changed during approval.");
		}
		const decision = await confirm(api, fullName, args, form);
		if (typeof decision !== "boolean") return decision;
		const finished = await this.invoke(
			{ ...request, answer: { requestState: form.requestState, allow: decision } },
			api.signal,
		);
		if (finished.kind !== "complete")
			throw new Error("Google requested a new confirmation. Submit the action again.");
		return finished;
	}

	allowedMcpTools(agent: { id: string; profileId?: string }, rows: Awaited<ReturnType<TomeDb["listMcpServersRaw"]>>) {
		const out = new Map<string, string>();
		const sources = this.sources;
		for (const row of rows) {
			if (!row.enabled) continue;
			if (
				row.agentIds.length > 0 &&
				(!row.agentIds.includes(agent.id) || (agent.profileId && !row.agentIds.includes(agent.profileId)))
			)
				continue;
			const conn = sources.find((c) => c.id === row.id);
			if (!conn) continue;
			for (const { name, tool } of conn.bindings) {
				const previous = tool.name.replace(/[^a-zA-Z0-9_-]/g, "_");
				out.set(name, `mcp__${conn.slug}__${previous}`);
			}
		}
		return out;
	}

	async close() {
		await Promise.all([...this.#connections.keys()].map((id) => this.disconnect(id)));
	}
}
