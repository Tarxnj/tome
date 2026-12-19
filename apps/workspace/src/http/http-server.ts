import { requireSupportedNode } from "../../plugins/installation/server/node-version.js";
import { socketHandler } from "./websocket-upgrade.js";
import { closeInOrder } from "../shutdown.js";
import { appPreviews } from "../../plugins/preview/server/app-preview.js";
import { oauthErrorHtml, oauthPageHeaders, oauthPendingHtml, oauthSuccessHtml } from "@tome/ai/utils/oauth-page";
import { appVersion } from "../app-paths.js";
import { workspaceGuide } from "../../plugins/chat/server/system-prompt.js";
import { TailscalePhone } from "../../plugins/devices/server/tailscale.js";
import type { WorkspaceTunnel } from "../../plugins/devices/server/workspace-tunnel.js";
import { createServer as secureServer } from "node:https";
import { requireIsolation } from "../workers/workspace-isolation.js";
import { handleConnectionRequest } from "../../plugins/connections/server/routes.js";
import {
	cancelPairing,
	remoteOriginAllowed,
	deviceSettings,
	forgetDevice,
	PhoneAccess,
	type PhoneOptions,
} from "../../plugins/devices/server/phone-access.js";
import { GuestLinks } from "../../plugins/sharing/server/guest-links.js";
import { guestDiscussion, ownerDiscussion, sharedChannels } from "../../plugins/sharing/server/discussions.js";
import { serveWebApp, serveGuest } from "./web-assets.js";
import { type ApiRequest, HttpError, sendJson, parseSchema, readJsonBody } from "./http-body.js";
import type { AudioTranscriber } from "@tome/ai/audio";
import type { AgentExtension } from "../extensions/agent-extension.js";
import { HostModules } from "../extensions/host-modules.js";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
	type BootstrapData,
	readSchema,
	UserSettingsSchema,
	type UiExtension,
	PROVIDER_CATALOG,
	TailscaleActionSchema,
	TunnelActionSchema,
} from "@tome/shared";
import { WebSocketServer } from "ws";
import { A2aManager } from "../../plugins/a2a/server/agent-bridge.js";

import { AuthManager } from "../../plugins/providers/server/auth-manager.js";
import { ComputerManager } from "../../plugins/computer/server/browser-sessions.js";
import { SqliteCredentialStore } from "../storage/credential-store.js";
import { TomeDb, DEFAULT_AGENT_ID } from "../storage/database.js";
import { McpManager } from "../../plugins/connections/server/mcp-connections.js";
import { WorkspaceRuntime } from "../workspace-runtime.js";
import { RequestAuth, resolveCanonicalPath, safeEqualStrings, SecretBox } from "../security.js";
import { acquireServerLock, type ServerLock } from "../host-lock.js";
import { EventHub } from "./websocket-events.js";

import { AppExtensions, type AppExtension } from "../extensions/app-registry.js";
import { WorkspaceUnavailable } from "../../plugins/execution/server/remote-workspace.js";
import { hasTmux } from "../../plugins/execution/server/terminals.js";
import { builtinApps } from "../extensions/builtin-apps.js";
import { optionalApps } from "../../plugins/extension-manager/server/optional-apps.js";
/** Configure host storage, network binding, sessions and workspace extensions. */
export interface CreateServerOptions {
	appExtensions?: readonly AppExtension[];
	backgroundHost?: BootstrapData["backgroundHost"];
	disabledApps?: readonly string[];
	phone?: PhoneOptions;
	temporaryPhoneEmail?: string;
	maxSubagentDepth?: number;
	disabledExtensions?: BootstrapData["disabledExtensions"];
	voice?: { label: string; transcribe: AudioTranscriber };
	extensions?: readonly AgentExtension[];
	extensionFiles?: readonly string[];
	offeredExtensions?: readonly string[];
	watchExtensions?: boolean;
	sessionWorkers?: boolean;
	isolateWorkspaces?: boolean;
	uiExtensions?: readonly UiExtension[];
	port?: number;
	host?: string;
	dataDir?: string;
	webDistDir?: string | null;
	useLock?: boolean;
	devMode?: boolean;
}

/** The running host, its services and the lifecycle handle returned by createTomeServer. */
export interface TomeServerInstance {
	readonly phonePort: number | undefined;
	readonly port: number;
	readonly host: string;
	readonly url: string;
	readonly token: string;
	readonly db: TomeDb;
	readonly auth: AuthManager;
	readonly computer: ComputerManager;
	readonly mcp: McpManager;
	readonly a2a: A2aManager;
	readonly runtime: WorkspaceRuntime;
	reloadUiExtensions(extensions: readonly UiExtension[]): void;
	reloadApp(extension: AppExtension): Promise<void>;
	close(): Promise<void>;
}

/** Start a workspace host and return its bound URL and service handles. */
export async function createTomeServer(options: CreateServerOptions = {}): Promise<TomeServerInstance> {
	requireSupportedNode();
	const host = options.host ?? "127.0.0.1";
	const requestedPort = options.port ?? 4188;
	const dataDir = resolveCanonicalPath(options.dataDir ?? join(homedir(), ".tome-workspace"));
	const modules = new HostModules(dataDir, options);
	const skillsDisabled = options.disabledExtensions?.includes("skills");
	const optional = optionalApps(dataDir, options);
	const apps = new AppExtensions({ ...options, disabledApps: optional.disabled }, [modules.app, ...builtinApps]);
	options = apps.options;
	const { launch } = apps;
	const marker = join(dataDir, "isolated-workspaces");
	const isolate = options.isolateWorkspaces || existsSync(marker);
	if (isolate) requireIsolation(dataDir);
	const hiddenTools = new Set(options.disabledExtensions);
	if (isolate || !hasTmux()) hiddenTools.add("terminals");
	if (isolate || !process.env.TOME_MACHINES?.trim()) hiddenTools.add("machines");
	if (isolate && launch) throw new Error("Private folders require the built-in session launcher.");
	const sessionWorkers = options.sessionWorkers || isolate || !!launch;
	const useLock = options.useLock ?? true;
	if (sessionWorkers && options.extensions?.length)
		throw new Error("Session workers require extensionFiles instead of in-memory extensions.");
	if (sessionWorkers && !useLock) throw new Error("Session workers require the server lock.");
	const devMode = options.devMode ?? process.env.TOME_DEV === "1";
	const peerToken = process.env.TOME_A2A_TOKEN;
	if (apps.usesBuiltin("connections") && options.phone?.remoteTasks && !peerToken)
		throw new Error("Set TOME_A2A_TOKEN before enabling remote tasks.");
	const validPeer = (req: IncomingMessage) =>
		Boolean(
			peerToken &&
				req.headers.authorization?.startsWith("Bearer ") &&
				safeEqualStrings(req.headers.authorization.slice(7), peerToken),
		);
	if (peerToken && peerToken.length < 32) throw new Error("TOME_A2A_TOKEN must contain at least 32 characters.");

	let lock: ServerLock | null = null;
	let db: TomeDb | null = null;
	let events: EventHub | null = null;
	let auth: AuthManager | null = null;
	let computer: ComputerManager | null = null;
	let mcp: McpManager | null = null;
	let runtime: WorkspaceRuntime | null = null;

	let phone: PhoneAccess | undefined;
	let guestLinks: GuestLinks | undefined;
	let tailscale: TailscalePhone | undefined;
	let tunnel: WorkspaceTunnel | undefined;
	let phoneServer: Server | undefined;
	let phonePort: number | undefined;
	let temporary:
		| Awaited<ReturnType<typeof import("../../plugins/devices/server/phone-tunnel.js").temporaryPhoneTunnel>>
		| undefined;
	if (options.temporaryPhoneEmail && options.phone) throw new Error("Choose one phone connection.");

	let stopListening: (() => Promise<void>[]) | undefined;
	let closing: Promise<void> | undefined;
	function close(): Promise<void> {
		let drained: Promise<void>[] = [];
		closing ??= closeInOrder([
			() => guestLinks?.close(),
			() => tailscale?.close(),
			// Stop accepting reconnects before closing clients, then drain before closing storage.
			() => {
				drained = stopListening?.() ?? [];
			},
			() => apps.close(),
			() => modules.close(),
			() => tunnel?.close(),
			() => temporary?.close(),
			() => phone?.close(),
			() => auth?.close(),
			() => events?.close(),
			() => computer?.close(),
			() => mcp?.close(),
			() => Promise.all(drained),
			() => runtime?.close(),
			() => db?.close(),
			() => lock?.release(),
		]);
		return closing;
	}

	try {
		if (useLock) {
			lock = acquireServerLock(dataDir, requestedPort);
		}

		const secrets = new SecretBox(dataDir);
		db = await TomeDb.open(dataDir, isolate);
		events = new EventHub();
		const credentials = new SqliteCredentialStore(db.sqlite, secrets);

		const activeEvents = events;
		auth = new AuthManager({
			db,
			credentials,
			secrets,
			onEndpointChanged: () => runtime?.syncWorkerProviders(),
			onOAuthUpdate: (session) => activeEvents.emit({ type: "oauth.updated", session }),
		});
		await auth.init();

		computer = new ComputerManager({
			dataDir,
			isolateWorkspaces: isolate,
			onActivity: (entry) => activeEvents.emit({ type: "computer.activity", entry }),
			onControl: (state) => activeEvents.emit({ type: "computer.control", state }),
		});

		mcp = new McpManager({ db, secrets });
		const a2a = new A2aManager({ db, secrets });
		const previews = appPreviews(db, { events });
		runtime = new WorkspaceRuntime({
			workspaceGuide: workspaceGuide(apps, options.backgroundHost),
			db,
			auth,
			computer,
			mcp,
			a2a,
			events,
			...(options.maxSubagentDepth !== undefined && { maxSubagentDepth: options.maxSubagentDepth }),
			memory: apps.usesBuiltin("agents") && !isolate,
			git: apps.usesBuiltin("git") && apps.usesBuiltin("projects"),
			...(apps.usesBuiltin("computer") && apps.usesBuiltin("preview") && { preview: previews.open }),
			...(sessionWorkers && {
				session: { kind: "host", files: modules.files, ...(launch !== undefined && { launch }) },
			}),
			...(options.disabledExtensions !== undefined && { disabledExtensions: options.disabledExtensions }),
		});
		if (apps.usesBuiltin("connections")) await mcp.init();
		const activeRuntime = runtime;
		mcp.setOnToolsChanged(() => activeRuntime.syncMcpTools());
		if (options.uiExtensions) activeRuntime.reloadUiExtensions(options.uiExtensions);
		if (isolate && !existsSync(marker)) writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
		const context = { db, previews, runtime, auth, computer, mcp, a2a, events, secrets, options };
		await modules.init(context, apps.usesBuiltin("modules"));
		const requestAuth = new RequestAuth(
			devMode
				? ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4188", "http://127.0.0.1:4188"]
				: [],
		);
		const webDistDir = options.webDistDir === undefined ? resolve(process.cwd(), "web/dist") : options.webDistDir;

		const liveDb = db;
		const liveAuth = auth;
		const liveComputer = computer;
		const liveMcp = mcp;
		const liveA2a = a2a;
		const liveRuntime = runtime;
		await apps.start(context);
		async function agentCard(baseUrl: string, current: boolean) {
			const [agents, skills] = await Promise.all([
				liveDb.listAgents(false),
				!apps.usesBuiltin("skills") || skillsDisabled ? [] : liveDb.skills.list(),
			]);
			return liveA2a.buildAgentCard(baseUrl, agents, skills, current);
		}

		const sharedPreviews = () => (apps.usesBuiltin("preview") && apps.usesBuiltin("computer") ? previews : undefined);
		const privateSharing = () =>
			options.phone?.sharing || (tailscale?.settings.status === "connected" && tailscale.settings.sharing);
		const serveGuestRequest = async ({ req, res, url, method }: ApiRequest, origin: string) => {
			const path = url.pathname;
			if (req.method === "GET" && /^\/share\/[a-f0-9-]{36}$/.test(path)) {
				serveGuest(res, webDistDir);
				return true;
			}
			if (req.method === "GET" && /^\/assets\/[\w.-]+\.(js|css|woff2?)$/.test(path)) {
				serveWebApp(res, url, webDistDir);
				return true;
			}
			if (path.startsWith("/api/share/")) {
				if (!remoteOriginAllowed(req, origin)) throw new HttpError(403, "This request came from another origin.");
				const channelId = await apps.withResources(
					(resources) =>
						guestDiscussion(
							{ req, res, url, method },
							liveDb.sqlite,
							liveRuntime,
							liveDb.attachmentsDir,
							apps.usesBuiltin("notes"),
							resources,
							sharedPreviews(),
						),
					modules.resourceServices(),
				);
				if (channelId) activeEvents.emit({ type: "discussion.updated", channelId });
				return true;
			}

			return false;
		};
		const online = new GuestLinks(liveDb.sqlite, serveGuestRequest, () =>
			activeEvents.emit({ type: "tools.updated" }),
		);
		guestLinks = online;
		await online.revokeTemporaryMembers();
		const sharingEnabled = () => privateSharing() || !!online.origin;
		const phoneReady = () =>
			Boolean(
				phone && (!temporary || temporary.active()) && (!tailscale || tailscale.settings.status === "connected"),
			);

		const handleApi = async (req: IncomingMessage, res: ServerResponse, url: URL, device?: string): Promise<void> => {
			const method = (req.method ?? "GET").toUpperCase();
			const path = url.pathname;

			if (method === "GET" && path === "/api/health") {
				sendJson(res, 200, {
					ok: true,
					service: "tome",
					version: appVersion,
					browserStatus: liveComputer.browserStatus,
					browserAvailable: liveComputer.browserAvailable,
				});
				return;
			}

			if (!device && devMode && method === "GET" && path === "/api/session") {
				if (!requestAuth.isOriginAllowed(req)) {
					throw new HttpError(403, "Origin not allowed.");
				}
				sendJson(res, 200, { token: requestAuth.token }, { "set-cookie": requestAuth.cookieHeader() });
				return;
			}

			if (!device && !requestAuth.isOriginAllowed(req)) {
				throw new HttpError(403, "Origin is not allowed.");
			}

			const authenticatedPeer = method === "POST" && path === "/api/a2a" && validPeer(req);
			if (authenticatedPeer) {
				if (!apps.usesBuiltin("connections")) throw new HttpError(404, "Connections disabled.");
				await handleConnectionRequest({ req, res, url, method }, liveMcp, liveA2a, liveRuntime);
				return;
			}
			if (!device && !requestAuth.hasValidToken(req)) {
				throw new HttpError(401, "Missing or invalid tome session token.");
			}
			if (/^\/api\/channels\/[^/]+\/sharing(?:\/|$)/.test(path)) {
				if (!sharingEnabled()) throw new HttpError(404, "Sharing is disabled.");
				const channelId = await apps.withResources(
					(resources) =>
						ownerDiscussion(
							{ req, res, url, method },
							liveDb.sqlite,
							privateSharing() ? phone?.origin : undefined,
							liveRuntime,
							resources,
							sharedPreviews(),
							online,
						),
					modules.resourceServices(),
				);
				if (channelId) activeEvents.emit({ type: "discussion.updated", channelId });
				return;
			}
			if (path === "/api/devices" || path.startsWith("/api/devices/")) {
				if (device) throw new HttpError(403, "Manage paired devices on the host.");
				if (path === "/api/devices/network" && (method === "GET" || method === "POST")) {
					if (!tunnel?.network) throw new HttpError(409, "Enroll this host in a machine group.");
					const { ownerRequest } = await import("../../plugins/devices/server/owner-network.js");
					sendJson(
						res,
						200,
						await ownerRequest(
							liveDb,
							liveRuntime,
							tunnel.network,
							method === "POST" ? await readJsonBody(req, 65536) : undefined,
						),
					);
				} else if (path === "/api/devices" && method === "GET") {
					const origin = phoneReady() && phone ? phone.origin : null;
					sendJson(res, 200, {
						...(await deviceSettings(liveDb.sqlite, origin, tunnel?.settings)),
						...(temporary ? { temporary: true } : {}),
						...(online.origin ? { guestLinks: true } : {}),
						...(tailscale ? { tailscale: tailscale.settings } : {}),
					});
				} else if (path === "/api/devices/guest-links" && (method === "POST" || method === "DELETE")) {
					if (method === "POST") await online.start();
					else await online.close();
					activeEvents.emit({ type: "tools.updated" });
					sendJson(res, 200, { enabled: !!online.origin });
				} else if (path === "/api/devices/tailscale" && method === "POST") {
					if (!tailscale) throw new HttpError(409, "A phone connection is already configured on this host.");
					const action = parseSchema(TailscaleActionSchema, await readJsonBody(req, 1024));
					await tailscale.update(action);
					sendJson(res, 200, tailscale.settings);
				} else if (path === "/api/devices/tunnel" && method === "POST") {
					if (!tunnel) throw new HttpError(409, "Configure the gateway on the host first.");
					await tunnel.update(parseSchema(TunnelActionSchema, await readJsonBody(req, 8192)));
					sendJson(res, 200, tunnel.settings);
				} else if (path === "/api/devices/pair" && method === "POST") {
					if (!phone || !phoneReady()) throw new HttpError(409, "Phone access is not configured.");
					sendJson(res, 201, await phone.issueCode());
				} else if (path === "/api/devices/pair" && method === "DELETE") {
					await cancelPairing(liveDb.sqlite, url.searchParams.get("expiresAt"));
					sendJson(res, 200, { ok: true });
				} else if (method === "DELETE" && /^\/api\/devices\/[a-f0-9-]{36}$/.test(path)) {
					const id = path.slice(path.lastIndexOf("/") + 1);
					if (phone) await phone.revoke(id);
					else await forgetDevice(liveDb.sqlite, id);
					sendJson(res, 200, { ok: true });
				} else throw new HttpError(404, "Device operation not found.");
				return;
			}
			if (path === "/api/optional-apps" && (method === "GET" || method === "POST")) {
				if (device) throw new HttpError(403, "Manage application services on the host.");
				if (method === "POST") {
					await optional.change(await readJsonBody(req, 1024), async (name, enabled, save) => {
						const feature = builtinApps.find((app) => app.name === name);
						if (!feature) throw new HttpError(400, "Unknown application service.");
						const uses = (key: string) => (key === name ? enabled : apps.usesBuiltin(key));
						const tools = name === "git" || name === "preview" || name === "skills";
						const busy = new HttpError(409, "Wait until agents and their workers are idle, then try again.");
						if (tools && (await liveRuntime.getBusySets()).waiting.size) throw busy;
						await apps.switchBuiltin(feature, enabled, () => {
							if (!tools) return save();
							const skills = uses("skills") && !skillsDisabled;
							if (
								!liveRuntime.updateTools(
									uses("git") && uses("projects"),
									uses("computer") && uses("preview") ? previews.open : undefined,
									skills,
									save,
								)
							)
								throw busy;
							if (skills) hiddenTools.delete("skills");
							else hiddenTools.add("skills");
						});
						activeEvents.emit({ type: "tools.updated" });
					});
				}
				sendJson(res, 200, optional.apps);
				return;
			}
			if (method === "GET" && path === "/api/app-services") {
				if (device) throw new HttpError(403, "Manage application services on the host.");
				sendJson(res, 200, apps.services());
				return;
			}
			if (method === "GET" && path === "/api/bootstrap") {
				const [settings, catalogue, agents, channels, skills, pendingApprovals, connections, a2aPeers, subagents] =
					await Promise.all([
						liveDb.getSettings(),
						liveAuth.getCatalogue(),
						liveDb.listAgents(true),
						liveRuntime.listChannels(),
						apps.usesBuiltin("skills") ? liveDb.skills.list() : [],
						liveDb.listApprovals({ status: "pending" }),
						apps.usesBuiltin("connections") ? liveMcp.listServers() : [],
						apps.usesBuiltin("connections") ? liveA2a.listPeers() : [],
						liveDb.listActiveSubagents(),
					]);
				sendJson(res, 200, {
					settings: readSchema(UserSettingsSchema, settings),
					catalogue,
					providerCatalog: PROVIDER_CATALOG,
					disabledApps: options.disabledApps ?? [],
					...(!device && options.backgroundHost ? { backgroundHost: options.backgroundHost } : {}),
					...(!device && options.appExtensions?.some((app) => app.name === "installation")
						? { managedInstallation: true }
						: {}),
					...(sharingEnabled() ? { discussions: await sharedChannels(liveDb.sqlite) } : {}),
					extensionTools: liveRuntime.extensionTools,
					disabledExtensions: [...hiddenTools],
					savedTools: options.disabledExtensions?.includes("tools") ? [] : liveRuntime.savedTools,
					agents,
					channels,
					skills,
					pendingApprovals,
					apps: connections,
					a2aPeers,
					activeSubagents: subagents,
					browserStatus: liveComputer.browserStatus,
					browserAvailable: liveComputer.browserAvailable,
					defaultAgentId: DEFAULT_AGENT_ID,
					isolateWorkspaces: isolate,
				} satisfies BootstrapData);
				return;
			}

			if (await apps.handle({ req, res, url, method, ...(device !== undefined && { device }) })) return;
			throw new HttpError(404, `Unknown API route: ${method} ${path}`);
		};

		const serve = (req: IncomingMessage, res: ServerResponse, device?: string): void => {
			const callbackPath = req.url?.split("?", 1)[0];
			const googleCallback = callbackPath === "/google-workspace-callback";
			const callback = req.method === "GET" && (googleCallback || callbackPath === "/app-sign-in-callback");
			if (apps.usesBuiltin("connections") && !device && callback && req.url && requestAuth.isHostAllowed(req)) {
				const query = new URL(req.url, "http://127.0.0.1").searchParams;
				const signIn = googleCallback
					? liveMcp.google.finish(query.get("state") ?? "", query.get("code") ?? "")
					: liveMcp.oauth.finish(query);
				void signIn
					.then(async (id) => {
						await liveMcp.connect(id);
						const app = (await liveMcp.listServers()).find((item) => item.id === id);
						res.writeHead(200, oauthPageHeaders);
						res.end(
							app?.status === "connected"
								? oauthSuccessHtml("App connected. You can close this tab and return to tome.")
								: oauthPendingHtml(
										"Sign-in accepted. Open Apps in tome to review the connection and retry tool discovery.",
									),
						);
					})
					.catch(() => {
						res.writeHead(400, oauthPageHeaders);
						res.end(oauthErrorHtml("Return to Apps in tome and reconnect."));
					});
				return;
			}
			if (!device && (!requestAuth.isHostAllowed(req) || requestAuth.isCrossSiteFetch(req))) {
				sendJson(res, 403, { error: "Host or cross-site request is not allowed." });
				return;
			}
			let url: URL;
			try {
				url = new URL(req.url ?? "/", `http://${req.headers.host || `${host}:${requestedPort}`}`);
			} catch {
				sendJson(res, 400, { error: "Invalid request URL." });
				return;
			}
			const currentCard = url.pathname === "/.well-known/agent-card.json";
			if (
				(currentCard || url.pathname === "/.well-known/agent.json") &&
				(req.method ?? "GET").toUpperCase() === "GET"
			) {
				if (!apps.usesBuiltin("connections")) {
					sendJson(res, 404, { error: "Connections disabled." });
					return;
				}
				const baseUrl = device && phone ? phone.origin : `http://${req.headers.host || `${host}:${requestedPort}`}`;
				void agentCard(baseUrl, currentCard)
					.then((card) => sendJson(res, 200, card))
					.catch((error: unknown) => {
						if (!res.headersSent) {
							sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
						}
					});
				return;
			}
			if (url.pathname.startsWith("/api/")) {
				void handleApi(req, res, url, device).catch((error: unknown) => {
					if (res.headersSent) return;
					if (error instanceof HttpError) {
						sendJson(res, error.status, { error: error.message });
						return;
					}
					const errName = error instanceof Error ? error.name : "";
					const message = error instanceof Error ? error.message : String(error);
					if (error instanceof WorkspaceUnavailable || errName === "ConversationBusy") {
						sendJson(res, 409, { error: message });
						return;
					}
					if (errName === "EntryNotVisible" || message === "Skill is unavailable for this agent.") {
						sendJson(res, 400, { error: message });
						return;
					}
					if (
						message === "Conversation not found." ||
						message === "Approval request not found." ||
						message === "Agent not found." ||
						message === "Underlying conversation record not found."
					) {
						sendJson(res, 404, { error: message });
						return;
					}
					sendJson(res, 500, { error: message });
				});
				return;
			}
			try {
				serveWebApp(res, url, webDistDir, device ? undefined : requestAuth);
			} catch {
				if (!res.headersSent) {
					res.writeHead(500, { "content-type": "text/plain" });
					res.end("Internal server error");
				}
			}
		};
		const server = createServer((req, res) => serve(req, res));

		const wss = new WebSocketServer({
			noServer: true,
			handleProtocols: (protocols) => {
				for (const proto of protocols) {
					if (proto === `tome-token.${requestAuth.token}`) return proto;
				}
				return false;
			},
		});

		stopListening = () => {
			const listeners = [server, phoneServer].filter((listener): listener is Server => !!listener?.listening);
			const drained = listeners.map((listener) => new Promise<void>((done) => listener.close(() => done())));
			drained.push(new Promise<void>((done) => wss.close(() => done())));
			return drained;
		};

		const attachWebSockets = socketHandler({
			wss,
			apps,
			liveDb,
			liveRuntime,
			liveComputer,
			requestAuth,
			activeEvents,
			isolate,
			terminalsDisabled: hiddenTools.has("terminals"),
			dataDir,
		});
		attachWebSockets(server);
		const startPhone = async (privateOrigin?: string) => {
			const remote = options.phone?.tls
				? secureServer({ ...options.phone.tls, minVersion: "TLSv1.3", handshakeTimeout: 10000 })
				: createServer();
			phoneServer = remote;
			const starting = (_req: IncomingMessage, res: ServerResponse) => {
				res.writeHead(503, { connection: "close" });
				res.end();
			};
			remote.on("request", starting);
			await new Promise<void>((resolve, reject) => {
				remote.once("error", reject);
				remote.listen(
					privateOrigin || options.temporaryPhoneEmail ? 0 : (options.phone?.port ?? 4189),
					"127.0.0.1",
					() => {
						remote.off("error", reject);
						resolve();
					},
				);
			});
			const address = remote.address();
			if (address && typeof address === "object") phonePort = address.port;

			let config: PhoneOptions | undefined = privateOrigin ? { origin: privateOrigin } : options.phone;
			if (options.temporaryPhoneEmail && phonePort) {
				const { temporaryPhoneTunnel } = await import("../../plugins/devices/server/phone-tunnel.js");
				temporary = await temporaryPhoneTunnel(phonePort, options.temporaryPhoneEmail);
				config = { origin: temporary.origin };
			}
			if (!config) throw new Error("Phone listener unavailable.");
			const access = await PhoneAccess.open(liveDb.sqlite, secrets, config);
			phone = access;
			remote.off("request", starting);
			remote.on("request", (req: IncomingMessage, res: ServerResponse) => {
				void (async () => {
					const url = new URL(req.url ?? "/", access.origin);
					const path = url.pathname;
					if (
						(req.method === "GET" || req.method === "HEAD") &&
						["/tome.webmanifest", "/phone-worker.js", "/tome-icon.png", "/tome-icon-512.png"].includes(path)
					) {
						serveWebApp(res, url, webDistDir);
						return;
					}
					if (path === "/api/network/incoming") {
						const caller = tunnel?.network?.caller(req.headers.authorization);
						if (req.method !== "POST" || req.headers.origin || !caller)
							throw new HttpError(403, "Owner machine access required.");
						const { machineRequest } = await import("../../plugins/devices/server/owner-network.js");
						sendJson(
							res,
							200,
							await machineRequest(
								liveDb,
								liveRuntime,
								liveAuth,
								caller,
								await readJsonBody(req, 16 * 1024 * 1024),
							),
						);
						return;
					}
					if (apps.usesBuiltin("connections") && options.phone?.remoteTasks) {
						const card = req.method === "GET" && path === "/.well-known/agent-card.json";
						if (card || (req.method === "POST" && path === "/api/a2a")) {
							if (!validPeer(req)) throw new HttpError(401, "A remote task token is required.");
							if (card) {
								sendJson(res, 200, await agentCard(access.origin, true));
							} else
								await handleConnectionRequest({ req, res, url, method: "POST" }, liveMcp, liveA2a, liveRuntime);
							return;
						}
					}
					if (online.owns(path)) throw new HttpError(404, "Guest link unavailable.");
					if (
						privateSharing() &&
						(await serveGuestRequest({ req, res, url, method: req.method ?? "GET" }, access.origin))
					)
						return;
					const device = await access.authorize(req, res, path);
					if (device) serve(req, res, device);
				})().catch((error: unknown) => {
					if (!res.headersSent)
						sendJson(res, error instanceof HttpError ? error.status : 500, {
							error: error instanceof HttpError ? error.message : "Phone connection failed.",
						});
				});
			});
			attachWebSockets(remote, access);
			if (options.phone?.tunnel && phonePort) {
				const { WorkspaceTunnel } = await import("../../plugins/devices/server/workspace-tunnel.js");
				tunnel = new WorkspaceTunnel(options.phone.tunnel, access.origin, phonePort, options.phone.tls?.cert);
			}
			access.notifications.start();
			if (!phonePort) throw new Error("Phone listener unavailable.");
			return phonePort;
		};
		if (options.phone || options.temporaryPhoneEmail) await startPhone();
		else {
			tailscale = new TailscalePhone(dataDir, startPhone, async () => {
				const listener = phoneServer;
				if (!listener) return;
				const access = phone;
				phoneServer = undefined;
				phonePort = undefined;
				phone = undefined;
				const stopped = new Promise<void>((done) => listener.close(() => done()));
				listener.closeAllConnections();
				await access?.close();
				await stopped;
				await liveDb.sqlite.run("DELETE FROM tome_app_pairing WHERE id=1");
			});
			tailscale.restore();
		}
		await new Promise<void>((resolveListen, rejectListen) => {
			server.once("error", rejectListen);
			server.listen(requestedPort, host, () => {
				server.off("error", rejectListen);
				resolveListen();
			});
		});

		const addr = server.address();
		const boundPort = typeof addr === "object" && addr ? addr.port : requestedPort;
		requestAuth.addAllowedOrigin(`http://127.0.0.1:${boundPort}`);
		requestAuth.addAllowedOrigin(`http://localhost:${boundPort}`);
		requestAuth.addAllowedOrigin(`http://[::1]:${boundPort}`);
		requestAuth.addAllowedOrigin(`http://${host}:${boundPort}`);
		requestAuth.addAllowedHost(`127.0.0.1:${boundPort}`);
		requestAuth.addAllowedHost(`localhost:${boundPort}`);
		requestAuth.addAllowedHost(`[::1]:${boundPort}`);
		requestAuth.addAllowedHost(`${host}:${boundPort}`);
		if (devMode) {
			requestAuth.addAllowedHost("127.0.0.1:5173");
			requestAuth.addAllowedHost("localhost:5173");
		}

		return {
			port: boundPort,
			get phonePort() {
				return phonePort;
			},
			host,
			url: `http://${host}:${boundPort}`,
			token: requestAuth.token,
			db: liveDb,
			auth: liveAuth,
			computer: liveComputer,
			mcp: liveMcp,
			a2a: liveA2a,
			runtime: liveRuntime,
			reloadApp: (extension) => apps.reload(extension),
			reloadUiExtensions(extensions) {
				activeRuntime.reloadUiExtensions(extensions);
			},
			close,
		};
	} catch (error) {
		try {
			await close();
		} catch (cleanup) {
			throw new AggregateError([error, cleanup], "Workspace startup and cleanup failed");
		}
		throw error;
	}
}
