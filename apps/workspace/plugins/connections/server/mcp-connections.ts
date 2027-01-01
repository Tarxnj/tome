import { mcpEndpointProblem } from "@tome/mcp/config";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { McpSignInRequired } from "@tome/mcp/oauth";
import { AppGrants, appFetch, reconnectDelay } from "./app-grants.js";
import { isRecord } from "@tome/kit/json";
import { HttpError } from "@tome/kit/http";
import { appVersion } from "../../../src/app-paths.js";
import {
	defineExtension,
	defineTool,
	type Extension,
	type ToolExecutionApi,
	type ToolPark,
	type ToolRegistration,
} from "@tome/agent";
import { closeOnce, notifyObserver } from "@tome/kit/observer";
import {
	HttpMcpTransport,
	McpClient,
	McpError,
	type McpAuthorizationChallenge,
	mcpToolBindings,
	createMcpOutput,
	mcpProgressWriter,
} from "@tome/mcp/client";
import { LocalMcpTransport } from "./local-transport.js";
import {
	readSchema,
	parseServiceUrl,
	canUseApp,
	type AppContextRequest,
	isMcpVariableName,
	GMAIL_READ_SCOPE,
	isGitHubApp,
	googleAppScope,
	type CreateMcpServerInput,
	type ConfigureApp,
	type McpServerConfig,
	type ChangeAppAuthentication,
	type McpEndpoint,
} from "@tome/shared";
import { type Static, Type } from "typebox";
import { appCatalog, readAppContext } from "./app-context.js";
import { readAppSuggestion } from "./app-access.js";
import {
	configureMcpServer,
	replaceMcpCredentials,
	type NewMcpServerRecord,
	getMcpServer,
	insertMcpServer,
} from "./connection-store.js";
import { GoogleWorkspaceAuth, googleSettings } from "./google-auth.js";
import { McpOAuth, accountSchema, savedClient, signInHints } from "./oauth.js";
import { callGoogleTool, googleCheckpoint, type GoogleCheckpoint, grantedGoogleTool } from "./google-tools.js";
import type { TomeDb } from "../../../src/storage/database.js";
import type { SecretBox } from "../../../src/security.js";

interface McpConnection {
	readonly connectionId: string;
	readonly grants: AppGrants;
	id: string;
	slug: string;
	name: string;
	status: "connecting" | "connected" | "error";
	lastError: string | null;
	bindings: Awaited<ReturnType<typeof mcpToolBindings>>;
	client: McpClient;
	signInRequired?: boolean;
	retry?: { at: string; timer: NodeJS.Timeout };
	googleWorkspace: boolean;
}

type ToolSource = Pick<McpConnection, "connectionId" | "id" | "slug" | "name" | "bindings" | "googleWorkspace">;

export type ConnectedCall = {
	actor: { conversationId: number; connectionId: string };
	serverId: string;
	toolName: string;
	args: Record<string, unknown>;
	answer?: Parameters<typeof callGoogleTool>[4];
};
const renderResult = createMcpOutput();

type AppResult =
	| Extract<Awaited<ReturnType<typeof callGoogleTool>>, { kind: "confirmation" }>
	| ({ kind: "complete"; text: string } & Awaited<ReturnType<typeof renderResult>>);
export interface ConnectedApps {
	sources: readonly ToolSource[];
	invoke(request: ConnectedCall, signal?: AbortSignal, report?: (text: string) => void): Promise<AppResult>;
}

type ConfirmGoogleTool = (
	api: ToolExecutionApi,
	tool: string,
	args: Record<string, unknown>,
	form: GoogleCheckpoint,
) => Promise<boolean | Extract<ToolPark<GoogleCheckpoint>, { kind: "sleep" }>>;

// Local apps can each launch a process. Restore a few together without spawning every saved command at once.
const RESTORE_CONCURRENCY = 4;
const RPC_TIMEOUT_MS = 25_000;
// Long-running operations may continue only while the server reports new work.
const TOOL_DEADLINE_MS = 5 * 60_000;
const environment = Type.Record(Type.String(), Type.String());
function hasCredentials(credentials: Static<typeof remoteSettings>) {
	return Boolean(credentials.bearer || credentials.google || credentials.remoteOAuth !== undefined);
}

function endpointFields(endpoint: McpEndpoint): McpEndpoint {
	return endpoint.transport === "http"
		? { transport: endpoint.transport, url: endpoint.url, command: null }
		: {
				transport: endpoint.transport,
				command: endpoint.command,
				...(endpoint.cwd && { cwd: endpoint.cwd }),
				url: null,
			};
}

const remoteSettings = Type.Object({
	bearer: Type.Optional(Type.Object({ token: Type.String() })),
	...signInHints,
	remoteOAuth: Type.Optional(Type.Union([accountSchema, Type.Null()])),
	...googleSettings.properties,
});

/** Manages the workspace’s connections to MCP servers and their tools. */
export class McpManager {
	readonly google: GoogleWorkspaceAuth;
	readonly oauth: McpOAuth;
	readonly #db: TomeDb;
	readonly #secrets: SecretBox;
	readonly #remote: ConnectedApps | undefined;
	readonly #onCatalogChange: ((id: string) => void) | undefined;
	#closed = false;
	readonly #connections = new Map<string, McpConnection>();
	readonly #closing = new Map<string, Promise<void>>();
	readonly #challenges = new Map<string, McpAuthorizationChallenge>();
	readonly #restoring = new Map<string, { prefix: string; ready: Promise<void>; finish: () => void }>();
	readonly #inFlightConnects = new Map<string, { ready: Promise<void>; agentIds?: string[]; name?: string }>();
	#onToolsChanged: () => void = () => {};

	constructor(options: {
		db: TomeDb;
		secrets: SecretBox;
		onToolsChanged?: () => void;
		onCatalogChange?: (id: string) => void;
		remote?: ConnectedApps;
	}) {
		this.#db = options.db;
		this.#remote = options.remote;
		this.#onCatalogChange = options.onCatalogChange;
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

	async #tryConnect(id: string, attempt = 0) {
		try {
			await this.connect(id, attempt);
		} catch {
			process.emitWarning("Could not start a connected app. Check Apps for details.");
		}
	}

	async init(): Promise<void> {
		const configs = await this.#db.listMcpServersRaw();
		if (this.#closed || this.restoring) return;
		for (const { id, slug, enabled } of configs) {
			if (!enabled) continue;
			const { promise, resolve } = Promise.withResolvers<void>();
			this.#restoring.set(id, { prefix: `mcp__${slug}__`, ready: promise, finish: resolve });
		}
		const queue = [...this.#restoring.keys()].values();
		const restore = async () => {
			for (const id of queue) {
				if (!this.#restoring.has(id)) continue;
				try {
					await this.#tryConnect(id);
				} finally {
					this.#finishRestore(id);
				}
			}
		};
		for (let i = 0, n = Math.min(RESTORE_CONCURRENCY, this.#restoring.size); i < n; i++) void restore();
	}

	#finishRestore(id: string) {
		this.#restoring.get(id)?.finish();
		this.#restoring.delete(id);
	}

	get restoring() {
		return this.#restoring.size > 0;
	}

	pendingTools(names: readonly string[]) {
		return [...this.#restoring.values()]
			.filter(({ prefix }) => names.some((name) => name.startsWith(prefix)))
			.map(({ ready }) => ready);
	}

	waitForTools(names: readonly string[]) {
		if (!this.restoring) return;
		const pending = this.pendingTools(names);
		return pending.length ? Promise.all(pending).then(() => undefined) : undefined;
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
			const address = row.transport === "http" ? new URL(row.url) : undefined;
			const reenterAddress = address && mcpEndpointProblem(address, false);
			if (address) credentialError ??= reenterAddress || mcpEndpointProblem(address, hasCredentials(credentials));
			const conn = credentialError ? undefined : this.#connections.get(row.id);
			const status = conn?.status ?? (this.#restoring.has(row.id) ? "connecting" : "disconnected");
			const signedIn = Boolean(
				credentials.remoteOAuth || credentials.google?.access_token || credentials.google?.refresh_token,
			);
			const browserSignIn = "remoteOAuth" in credentials || Boolean(conn?.signInRequired && !credentials.google);
			const supportsRegistration = !!credentials.google || (isGitHubApp(row.url) && browserSignIn);
			const hostClient = credentials.google ? process.env.TOME_GOOGLE_CLIENT_ID : process.env.TOME_GITHUB_CLIENT_ID;
			const clientSetup = supportsRegistration && (savedClient(credentials) ? "saved" : !hostClient && "required");
			const signInRequired =
				!credentialError &&
				row.enabled &&
				(browserSignIn || !!credentials.google) &&
				(!signedIn || !!conn?.signInRequired);
			return {
				id: row.id,
				slug: row.slug,
				name: row.name,
				...(address && reenterAddress
					? { transport: "http" as const, command: null, url: address.origin, reenterAddress: true }
					: endpointFields(row)),
				args: row.args,
				env: envKeys,
				googleSignIn: Boolean(credentials.google),
				browserSignIn,
				...(signInRequired && { signInRequired }),
				...(!reenterAddress && clientSetup && { clientSetup }),
				...(conn?.retry && { retryAt: conn.retry.at }),
				...(!reenterAddress && signedIn && { signedIn }),
				...(credentials.bearer && { usesAccessToken: true }),
				...(credentials.gmailCompose ? { gmailCompose: true } : {}),
				enabled: row.enabled,
				agentIds: row.agentIds,
				...(conn?.status === "connected" && !conn.googleWorkspace && appCatalog(conn.client)),
				tools: conn?.bindings.map(({ tool: t }) => ({ name: t.name, description: t.description ?? "" })) ?? [],
				status: credentialError ? "error" : status,
				lastError: credentialError ?? conn?.lastError ?? null,
				createdAt: row.createdAt,
				updatedAt: row.updatedAt,
			};
		});
	}

	async addSuggestedApp(approvalId: string) {
		const { id, created } = await this.#db.sqlite.transaction(async (tx) => {
			const { appId, name, url, agentIds } = await readAppSuggestion(this.#db, approvalId, tx);
			if (await getMcpServer(tx, appId)) return { id: appId, created: false };
			const record = await this.#serverRecord({
				name,
				transport: "http",
				url,
				command: null,
				args: [],
				env: {},
				agentIds,
			});
			await insertMcpServer(tx, record, appId);
			return { id: appId, created: true };
		});
		return this.#addedApp(id, created);
	}

	async addServer(input: CreateMcpServerInput): Promise<McpServerConfig> {
		const { id } = await this.#db.createMcpServer(await this.#serverRecord(input));
		return this.#addedApp(id, true);
	}

	async configureServer(id: string, { updatedAt, connection }: ConfigureApp) {
		const record = await this.#serverRecord(connection);
		const next = await configureMcpServer(this.#db.sqlite, id, updatedAt, record);
		if (next.id !== id) await this.#forgetServer(id);
		else {
			const opening = this.#inFlightConnects.get(id);
			if (opening) opening.name = record.name;
			const live = this.#connections.get(id);
			if (live) live.name = record.name;
			this.#notifyToolsChanged();
		}
		return this.#addedApp(next.id, next.enabled && next.id !== id);
	}

	async #addedApp(id: string, created: boolean) {
		if (created) await this.#tryConnect(id);
		const app = (await this.listServers()).find((item) => item.id === id);
		if (!app) throw new HttpError(409, "This app was removed.");
		return app;
	}

	async #serverRecord(input: CreateMcpServerInput): Promise<NewMcpServerRecord> {
		if (input.transport === "http") {
			const address = parseServiceUrl(input.url);
			if (!address) throw new HttpError(400, "MCP app URL must use HTTP or HTTPS without embedded credentials.");
			const problem = mcpEndpointProblem(address, !!(input.bearerToken || input.browserSignIn));
			if (problem) throw new HttpError(400, problem);
			if (input.args.length || Object.keys(input.env).length || input.cwd !== undefined)
				throw new HttpError(400, "Arguments, working folders and environment variables require a local command.");
		} else {
			if (input.bearerToken) throw new HttpError(400, "Bearer tokens require a remote app.");
			if (
				input.cwd !== undefined &&
				(!isAbsolute(input.cwd) ||
					!(await stat(input.cwd).then(
						(s) => s.isDirectory(),
						() => false,
					)))
			)
				throw new HttpError(400, "Choose an existing folder on the host using its full path.");
			if (
				[input.command, ...input.args, ...Object.values(input.env)].some((value) => value.includes("\0")) ||
				!Object.keys(input.env).every(isMcpVariableName)
			)
				throw new HttpError(400, "Check the local command, arguments and environment variable names.");
		}
		if (input.clientId && !input.browserSignIn) throw new HttpError(400, "A client ID requires browser sign-in.");
		const googleScope = input.transport === "http" && googleAppScope(input.url);
		if (googleScope && input.bearerToken) throw new HttpError(400, "Use Google sign-in for this service.");
		if (input.browserSignIn && (input.transport !== "http" || input.bearerToken || googleScope))
			throw new HttpError(400, "Choose one sign-in method for an HTTP connection.");
		if (input.gmailCompose && googleScope !== GMAIL_READ_SCOPE) {
			throw new HttpError(400, "Draft and send access requires a Gmail connection using Google sign-in.");
		}
		const credential =
			input.transport === "http"
				? input.bearerToken
					? { bearer: { token: input.bearerToken } }
					: googleScope
						? { google: {}, ...(input.gmailCompose ? { gmailCompose: true } : {}) }
						: input.browserSignIn
							? { remoteOAuth: null, ...(input.clientId && { clientId: input.clientId }) }
							: null
				: Object.keys(input.env).length
					? input.env
					: null;
		const envEnc = credential ? this.#secrets.encrypt(JSON.stringify(credential)) : null;
		return { name: input.name.trim(), ...endpointFields(input), args: input.args, envEnc, agentIds: input.agentIds };
	}

	beginSignIn(id: string, redirect: string) {
		return this.oauth.begin(id, redirect, this.#challenges.get(id));
	}

	cancelSignIn(id: string) {
		this.google.cancel(id);
		this.oauth.cancel(id);
	}

	async changeAuthentication(id: string, method: ChangeAppAuthentication | { method: "sign-out" }) {
		const row = await this.#db.getMcpServer(id);
		if (!row) throw new HttpError(404, "App not found.");
		if (row.transport !== "http" || !row.enabled) throw new HttpError(400, "Enable a remote app first.");
		const problem = mcpEndpointProblem(
			new URL(row.url),
			method.method !== "sign-out" && method.method !== "automatic",
		);
		if (problem) throw new HttpError(400, problem);
		const google = googleAppScope(row.url);
		if (method.method === "registration" && !google && !isGitHubApp(row.url))
			throw new HttpError(400, "Use a public client ID for this app.");
		if (
			google &&
			method.method !== "sign-out" &&
			method.method !== "registration" &&
			!(method.method === "browser" && !method.clientId)
		)
			throw new HttpError(400, "Use Google sign-in for this service.");
		let saved: Static<typeof remoteSettings> | null = null;
		let current: Static<typeof remoteSettings> = {};
		if (row.envEnc) {
			try {
				current = readSchema(remoteSettings, JSON.parse(this.#secrets.decrypt(row.envEnc)));
			} catch {
				// Replacing damaged credentials must still work without the previous key.
				current = {};
			}
		}
		const challenge = this.#challenges.get(id);
		const metadata = challenge?.resourceMetadata ?? current.remoteOAuth?.metadata ?? current.metadata;
		const initialScope =
			current.remoteOAuth?.initialScope ??
			current.initialScope ??
			(!current.remoteOAuth && !challenge?.error && challenge?.scope);
		const hints = { ...(metadata && { metadata }), ...(initialScope && { initialScope }) };
		if (method.method === "sign-out" || method.method === "registration" || method.method === "browser") {
			const registration =
				method.method === "sign-out"
					? savedClient(current)
					: method.method === "registration"
						? method.client
						: method.clientId
							? { clientId: method.clientId }
							: undefined;
			saved = google
				? { google: {}, ...(current.gmailCompose && { gmailCompose: true }) }
				: { remoteOAuth: null, ...hints };
			if (registration) {
				saved.registration = registration;
				const issuer = current.remoteOAuth?.issuer ?? current.registeredIssuer;
				if (method.method === "sign-out" && issuer) saved.registeredIssuer = issuer;
			}
		} else if (method.method === "token") {
			saved = { bearer: { token: method.bearerToken }, ...hints };
		}
		this.cancelSignIn(id);
		await replaceMcpCredentials(
			this.#db.sqlite,
			id,
			row.envEnc,
			saved ? this.#secrets.encrypt(JSON.stringify(saved)) : null,
			"replace",
		);
		if (method.method !== "browser" && method.method !== "registration") this.#challenges.delete(id);
		await this.credentialsChanged(id);
		return (await this.listServers()).find((app) => app.id === id);
	}

	/** Discard discovery that may have started with a different browser grant. */
	async credentialsChanged(id: string) {
		const closing = this.disconnect(id);
		this.#notifyToolsChanged();
		await closing;
		await this.#tryConnect(id);
	}

	async updateServer(
		id: string,
		patch: { enabled?: boolean; agentIds?: string[] },
	): Promise<McpServerConfig | undefined> {
		const updated = await this.#db.updateMcpServer(id, patch);
		if (!updated) return undefined;
		if (patch.agentIds) {
			const agentIds = [...patch.agentIds];
			const opening = this.#inFlightConnects.get(id);
			// A pending settings read may return the grant from before this change.
			if (opening) opening.agentIds = agentIds;
			this.#connections.get(id)?.grants.update(agentIds);
		}
		if (patch.enabled === false) {
			this.cancelSignIn(id);
			await this.disconnect(id);
		} else if (patch.enabled === true) {
			await this.#tryConnect(id);
		}
		this.#notifyToolsChanged();
		const all = await this.listServers();
		return all.find((s) => s.id === id);
	}

	async removeServer(id: string): Promise<boolean> {
		const removed = await this.#db.deleteMcpServer(id);
		await this.#forgetServer(id);
		return removed;
	}

	async #forgetServer(id: string) {
		this.cancelSignIn(id);
		this.#challenges.delete(id);
		const closing = this.disconnect(id);
		this.#notifyToolsChanged();
		await closing;
	}

	connect(id: string, attempt = 0): Promise<void> {
		if (this.#closed) return Promise.reject(new Error("The connected apps service is closed."));
		const existing = this.#inFlightConnects.get(id);
		if (existing) return existing.ready;
		const current = (): boolean => this.#inFlightConnects.get(id)?.ready === promise;
		const promise: Promise<void> = this.#connectInner(id, current, attempt).finally(() => {
			if (current()) {
				this.#inFlightConnects.delete(id);
			}
		});
		this.#inFlightConnects.set(id, { ready: promise });
		return promise;
	}

	async #connectInner(id: string, current: () => boolean, attempt: number): Promise<void> {
		await this.#closeClient(id);
		if (!current()) return;
		const cfg = await this.#db.getMcpServer(id);
		if (!current()) return;
		if (!cfg) throw new HttpError(404, "MCP app not found.");
		if (!cfg.enabled) return;
		// A removed app fails the lookup immediately. An enabled app waits for its previous program.
		const closing = this.#closing.get(id);
		if (closing) {
			await closing;
			if (!current()) return;
		}
		const raw: unknown = cfg.envEnc ? JSON.parse(this.#secrets.decrypt(cfg.envEnc)) : {};
		const settings = readSchema(remoteSettings, cfg.transport === "http" ? raw : {});
		const googleWorkspace = cfg.transport === "http" && Boolean(googleAppScope(cfg.url));
		if (
			cfg.transport === "http" &&
			(settings.remoteOAuth === null || mcpEndpointProblem(new URL(cfg.url), hasCredentials(settings)))
		)
			return;
		if (googleWorkspace && settings.google && !settings.google.access_token && !settings.google.refresh_token) return;
		const transport =
			cfg.transport === "stdio"
				? new LocalMcpTransport(cfg.command, cfg.args, readSchema(environment, raw), cfg.cwd)
				: new HttpMcpTransport({
						url: cfg.url,
						timeoutMs: TOOL_DEADLINE_MS,
						fetch: appFetch(
							cfg.url,
							googleWorkspace && settings.google
								? (rejected) => this.google.token(id, rejected)
								: settings.remoteOAuth
									? (rejected) => this.oauth.token(id, rejected)
									: settings.bearer?.token,
							(error, hint) => {
								if (!canRefresh()) return;
								if (hint) {
									conn.signInRequired = true;
									this.#challenges.set(id, hint);
								}
								failed(error);
							},
						),
					});
		const client = new McpClient({
			clientInfo: { name: "tome", version: appVersion },
			...(googleWorkspace && { protocol: "stateless", clientCapabilities: { elicitation: { form: {} } } }),
			onError: () => process.emitWarning("A background operation for a connected app failed."),
			requestTimeoutMs: RPC_TIMEOUT_MS,
			transport,
		});
		const opening = this.#inFlightConnects.get(id);
		const conn: McpConnection = {
			connectionId: randomUUID(),
			grants: new AppGrants(opening?.agentIds ?? cfg.agentIds),
			id,
			slug: cfg.slug,
			name: opening?.name ?? cfg.name,
			status: "connecting",
			lastError: null,
			bindings: [],
			client,
			googleWorkspace,
		};
		this.#connections.set(id, conn);
		let authorizationRejected = false;
		const canRefresh = () => !authorizationRejected && this.#connections.get(id) === conn;
		const refresh = async () => {
			if (!canRefresh()) return;
			const capabilities = client.capabilities;
			const tools =
				!capabilities?.tools && (capabilities?.resources || capabilities?.prompts) ? [] : await client.listTools();
			if (!canRefresh()) return;
			const allowed = tools.filter(
				(t) =>
					t.name.length > 0 &&
					(!googleWorkspace || !settings.google || grantedGoogleTool(t, settings.gmailCompose === true)),
			);
			const bindings = await mcpToolBindings(`mcp__${conn.slug}__`, allowed, googleWorkspace ? "auto" : "unsafe");
			if (!canRefresh() || !client.connected) return;
			clearTimeout(conn.retry?.timer);
			delete conn.retry;
			attempt = 0;
			conn.bindings = bindings;
			this.#challenges.delete(id);
			conn.status = "connected";
			conn.lastError = null;
			this.#notifyToolsChanged();
		};
		const failed = (error: unknown) => {
			if (!canRefresh()) return;
			authorizationRejected =
				error instanceof McpSignInRequired ||
				(error instanceof McpError && (error.code === 401 || error.code === 403));
			clearTimeout(conn.retry?.timer);
			delete conn.retry;
			const delay = cfg.transport === "http" && !authorizationRejected ? reconnectDelay(error, attempt) : undefined;
			if (delay !== undefined) {
				const timer = setTimeout(async () => {
					await opening?.ready.catch(() => {});
					if (canRefresh() && conn.retry?.timer === timer) void this.#tryConnect(id, attempt + 1);
				}, delay).unref();
				conn.retry = { at: new Date(Date.now() + delay).toISOString(), timer };
			}
			conn.status = "error";
			conn.bindings = [];
			conn.lastError =
				(transport instanceof LocalMcpTransport && transport.lastError) ||
				(error instanceof Error ? error.message : String(error));
			this.#notifyToolsChanged();
		};
		try {
			await client.connect();
			let pendingRefresh = Promise.resolve();
			const update = () => {
				pendingRefresh = pendingRefresh.then(refresh, refresh);
				return pendingRefresh;
			};
			client.onListChange(async (changed) => {
				if (!canRefresh()) return;
				if (changed.has("prompts") || changed.has("resources")) notifyObserver(() => this.#onCatalogChange?.(id));
				if (changed.has("tools")) await update().catch(failed);
			});
			client.onClose(() => {
				if (!canRefresh() || conn.status === "error") return;
				const expired = transport instanceof HttpMcpTransport && conn.status === "connected";
				failed(new Error("MCP server disconnected."));
				// Discover the replacement session, never replay the interrupted tool.
				if (expired) void this.#tryConnect(id);
			});
			await update();
		} catch (error) {
			failed(error);
			await client.close();
		}
	}

	disconnect(id: string) {
		this.#finishRestore(id);
		this.#inFlightConnects.delete(id);
		return this.#closing.get(id) ?? this.#closeClient(id);
	}
	#closeClient(id: string) {
		const conn = this.#connections.get(id);
		if (!conn) return Promise.resolve();
		this.#connections.delete(id);
		clearTimeout(conn.retry?.timer);
		const closing = conn.client.close().finally(() => this.#closing.delete(id));
		this.#closing.set(id, closing);
		return closing;
	}

	async context(id: string, request: AppContextRequest, signal: AbortSignal) {
		const current = this.#connections.get(id);
		if (current?.status !== "connected" || current.googleWorkspace)
			throw new HttpError(409, "Connect this app first.");
		const result = await readAppContext(this.#db, id, current, request, signal).catch((error: unknown) =>
			error instanceof HttpError
				? error
				: new HttpError(502, "Couldn’t load this content. Check the connection in Apps."),
		);
		if (this.#connections.get(id) !== current || current.status !== "connected")
			throw new HttpError(409, "The connection changed. Open it again.");
		if (result instanceof HttpError) throw result;
		return result;
	}

	get connectedAppIds(): ReadonlySet<string> {
		return new Set(this.sources.map(({ id }) => id));
	}

	get sources(): readonly ToolSource[] {
		return (
			this.#remote?.sources ??
			[...this.#connections.values()]
				.filter((c) => c.status === "connected")
				.map(({ id, slug, name, bindings, googleWorkspace, connectionId }) => ({
					id,
					slug,
					name,
					bindings,
					googleWorkspace,
					connectionId,
				}))
		);
	}

	async invoke(request: ConnectedCall, signal?: AbortSignal, report?: (text: string) => void): Promise<AppResult> {
		if (this.#remote) return this.#remote.invoke(request, signal, report);
		const { serverId, toolName, args, answer, actor } = request;
		const current = this.#connections.get(serverId);
		if (current?.status !== "connected") throw new Error("Connected app is unavailable. Reconnect it in Apps.");
		const chat = await this.#db.getChannelByRuntimeId(actor.conversationId);
		if (!chat || chat.movedTo) throw new Error("App access changed. Check the connection in Apps.");
		using access = current.grants.watch(chat, signal);
		const permitted = () =>
			!access.revoked.aborted &&
			actor.connectionId === current.connectionId &&
			this.#connections.get(serverId) === current &&
			current.status === "connected";
		if (!permitted()) throw new Error("App access changed. Check the connection in Apps.");
		const binding = current.bindings.find(({ tool }) => tool.name === toolName);
		if (!binding)
			throw new Error(
				current.googleWorkspace
					? "The Google connection does not grant this tool. It is no longer connected."
					: "This tool is no longer available in the connected app.",
			);
		if (answer && !current.googleWorkspace) throw new Error("The Google connection changed during approval.");
		const options = {
			signal: access.signal,
			timeoutMs: TOOL_DEADLINE_MS,
			idleTimeoutMs: RPC_TIMEOUT_MS,
			...(report && {
				onProgress: mcpProgressWriter((message) => {
					if (permitted()) report(message);
				}),
			}),
		};
		const changed = () =>
			new Error("App access changed while this action was running. Check the service before retrying.");
		let result: Awaited<ReturnType<typeof callGoogleTool>>;
		try {
			result = current.googleWorkspace
				? await callGoogleTool(current.client, toolName, args, options, answer)
				: { kind: "complete" as const, reply: await current.client.callTool(toolName, args, options) };
		} catch (error) {
			if (permitted()) throw error;
			if (error instanceof McpError && error.code === 404)
				throw new Error("The app session expired (HTTP 404). Check the service before retrying.");
			throw changed();
		}
		if (!permitted()) throw changed();
		if (result.kind === "confirmation") return result;
		const output = await renderResult(binding.tool, result.reply, { signal: access.signal });
		if (!permitted()) throw changed();
		const text =
			output.output
				.map((item) => (item.type === "text" ? item.text : `[image ${item.mimeType}]`))
				.join("\n")
				.trim() || "(no output)";
		return { kind: "complete", text, ...output };
	}

	buildExtensions(confirmGoogle: ConfirmGoogleTool, sources = this.sources): Extension<ToolRegistration>[] {
		const extensions: Extension<ToolRegistration>[] = [];
		const sortedConnections = sources.toSorted((a, b) => a.slug.localeCompare(b.slug));

		for (const conn of sortedConnections) {
			const sortedTools = conn.bindings.toSorted((a, b) => a.tool.name.localeCompare(b.tool.name));
			const registrations: ToolRegistration[] = sortedTools.map(({ tool, ...binding }) => {
				return defineTool({
					...binding,
					description: `[${conn.name}] ${tool.description || tool.name}`,
					execute: async (args, api) => {
						if (!isRecord(args)) throw new TypeError("Connected tool arguments must be an object.");
						const request: ConnectedCall = {
							serverId: conn.id,
							toolName: tool.name,
							args,
							actor: { conversationId: api.conversationId, connectionId: conn.connectionId },
						};
						const result = conn.googleWorkspace
							? await this.#runGoogleTool(request, binding.name, api, confirmGoogle)
							: await this.invoke(request, api.signal, api.output);
						if ("kind" in result && result.kind === "confirmation")
							throw new Error("The connected tool requires confirmation.");
						if (!("text" in result)) return result;
						return {
							output: result.output,
							...(result.structuredOutput !== undefined && { structuredOutput: result.structuredOutput }),
							isError: result.isError,
							details: { server: conn.name, tool: tool.name },
						};
					},
				});
			});
			extensions.push(
				defineExtension({
					name: `tome-mcp-${conn.id}`,
					...(registrations.length && { namespace: { name: `mcp__${conn.slug}`, description: conn.name } }),
					tools: registrations,
				}),
			);
		}
		return extensions;
	}

	async #runGoogleTool(request: ConnectedCall, fullName: string, api: ToolExecutionApi, confirm: ConfirmGoogleTool) {
		const { serverId, args } = request;
		let form: GoogleCheckpoint;
		if (api.checkpoint === undefined) {
			const initial = await this.invoke(request, api.signal, api.output);
			if (initial.kind === "complete") return initial;
			form = { serverId, requestState: initial.requestState, prompt: initial.prompt };
		} else {
			form = readSchema(googleCheckpoint, api.checkpoint);
			if (form.serverId !== serverId) throw new Error("The Google connection changed during approval.");
		}
		const decision = await confirm(api, fullName, args, form);
		if (typeof decision !== "boolean") return decision;
		const finished = await this.invoke(
			{ ...request, answer: { requestState: form.requestState, allow: decision } },
			api.signal,
			api.output,
		);
		if (finished.kind !== "complete")
			throw new Error("Google requested a new confirmation. Submit the action again.");
		return finished;
	}

	allowedMcpTools(agent: { id: string; profileId?: string }, rows: Awaited<ReturnType<TomeDb["listMcpServersRaw"]>>) {
		const out = new Map<string, string>();
		const sources = this.sources;
		for (const row of rows) {
			if (!canUseApp(agent, row)) continue;
			const conn = sources.find((c) => c.id === row.id);
			if (!conn) continue;
			for (const { name, tool } of conn.bindings) {
				const previous = tool.name.replace(/[^a-zA-Z0-9_-]/g, "_");
				out.set(name, `mcp__${conn.slug}__${previous}`);
			}
		}
		return out;
	}

	readonly close = closeOnce(async () => {
		this.#closed = true;
		for (const id of this.#restoring.keys()) this.#finishRestore(id);
		this.#inFlightConnects.clear();
		this.#challenges.clear();
		const results = await Promise.allSettled([
			this.google.close(),
			this.oauth.close(),
			...this.#closing.values(),
			...[...this.#connections.keys()].map((id) => this.#closeClient(id)),
		]);
		const failures = results.filter((result) => result.status === "rejected").map((result) => result.reason);
		if (failures.length === 1) throw failures[0];
		if (failures.length) throw new AggregateError(failures, "Could not close connected apps.");
	});
}
