import { pairingPage } from "../../plugins/devices/server/pairing-page.js";
import { WorkspaceOwners } from "../../plugins/devices/server/owners.js";
import { findOnPath } from "../executables.js";
import type { temporaryPhoneTunnel } from "../../plugins/devices/server/phone-tunnel.js";
import { requireSupportedNode } from "../../plugins/installation/server/node-version.js";
import { socketHandler } from "./websocket-upgrade.js";
import { closeInOrder } from "../shutdown.js";
import { appPreviews } from "../../plugins/preview/server/app-preview.js";
import { oauthErrorHtml, oauthPageHeaders, oauthPendingHtml, oauthSuccessHtml } from "@tome/ai/utils/oauth-page";
import { appVersion } from "../app-paths.js";
import { workspaceGuide } from "../../plugins/chat/server/system-prompt.js";
import { TailscalePhone } from "../../plugins/devices/server/tailscale.js";
import type { ChatSync } from "../../plugins/devices/server/chat-sync.js";
import type { WorkspaceTunnel } from "../../plugins/devices/server/workspace-tunnel.js";
import { createServer as secureServer } from "node:https";
import { requireIsolation } from "../workers/workspace-isolation.js";
import { handleConnectionRequest } from "../../plugins/connections/server/routes.js";
import {
	administrationChange,
	changeAdministration,
	type DeviceSession,
	cancelPairing,
	clearPairing,
	deviceSettings,
	forgetDevice,
	PhoneAccess,
	type PhoneOptions,
} from "../../plugins/devices/server/phone-access.js";
import { serveGuestUpdates } from "../../plugins/sharing/server/guest-updates.js";
import { GuestLinks } from "../../plugins/sharing/server/guest-links.js";
import { sharingRolePolicy, syncSharingRoles } from "../../plugins/sharing/server/sharing-roles.js";
import { guestDiscussion, ownerDiscussion, sharedChannels } from "../../plugins/sharing/server/discussions.js";
import { serveWebApp, serveGuest, serveWidgetFrame } from "./web-assets.js";
import {
	type ApiRequest,
	fetchListener,
	HttpError,
	listenHttp,
	canSendError,
	closeHttp,
	sendJson,
	parseSchema,
	readJsonBody,
} from "@tome/kit/http";
import type { AgentExtension } from "../extensions/agent-extension.js";
import { HostModules } from "../extensions/host-modules.js";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIPv6, type Socket } from "node:net";
import { promisify } from "node:util";
import { constants, gzip } from "node:zlib";
import { assetEncoding } from "@tome/kit/compression";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
	type BootstrapData,
	readSchema,
	UserSettingsSchema,
	type UiExtension,
	SignOutActionSchema,
	TailscaleActionSchema,
	TunnelActionSchema,
} from "@tome/shared";
import { WebSocketServer } from "ws";
import { A2aManager } from "../../plugins/a2a/server/agent-bridge.js";

import { AuthManager } from "../../plugins/providers/server/auth-manager.js";
import { ComputerManager } from "../../plugins/computer/server/browser-sessions.js";
import { checkLocalModules, localSessionLauncher } from "../workers/session-workers.js";
import { openHostKey, SqliteCredentialStore } from "../storage/credential-store.js";
import { TomeDb, DEFAULT_AGENT_ID } from "../storage/database.js";
import { McpManager } from "../../plugins/connections/server/mcp-connections.js";
import { WorkspaceRuntime } from "../workspace-runtime.js";
import { remoteOriginAllowed, safeEqualStrings } from "@tome/kit/auth/node";
import { RequestAuth, resolveDataDirectory, SecretBox } from "../security.js";
import { acquireServerLock, type ServerLock } from "../host-lock.js";
import { EventHub } from "./websocket-events.js";

import { AppExtensions, type AppExtension } from "../extensions/app-registry.js";
import { WorkspaceUnavailable } from "../../plugins/execution/server/remote-workspace.js";
import { hasNamedTerminals } from "../../plugins/execution/server/terminals.js";
import { builtinApps } from "../extensions/builtin-apps.js";
import { DeviceWork } from "../../plugins/extension-manager/server/device-work.js";
import { optionalApps, featureControl } from "../../plugins/extension-manager/server/optional-apps.js";
/** Configure host storage, network binding, sessions and workspace extensions. */
export interface CreateServerOptions {
	appExtensions?: readonly AppExtension[];
	backgroundHost?: BootstrapData["backgroundHost"];
	disabledApps?: readonly string[];
	phone?: PhoneOptions;
	temporaryPhoneEmail?: string;
	maxSubagentDepth?: number;
	disabledExtensions?: BootstrapData["disabledExtensions"];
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
	/** Absolute shared administrator policy file, read-only to the host. */
	policyFile?: string;
	/** Absolute installation shortcut JSON file. Personal bindings follow the owner’s sync preference. */
	shortcutsFile?: string;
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
	readyForRestart(): Promise<boolean>;
	reloadUiExtensions(extensions: readonly UiExtension[]): void;
	reloadApp(
		extension: AppExtension | readonly AppExtension[],
		options?: import("@tome/kit").PluginReloadOptions,
	): Promise<void>;
	close(): Promise<void>;
}

const compressSnapshot = promisify(gzip);

// The sidebar, search and active project all use the complete chat list on startup.
async function sendBootstrap(res: ServerResponse, data: BootstrapData) {
	const encoding = assetEncoding(res.req.headers["accept-encoding"], (kind) => kind === "gzip");
	res.setHeader("Vary", "Accept-Encoding");
	if (encoding === "identity") return sendJson(res, 200, data);
	res.setHeader("Cache-Control", "no-store");
	if (!encoding) {
		res.writeHead(406).end();
		return;
	}
	const body = await compressSnapshot(JSON.stringify(data), { level: constants.Z_BEST_SPEED });
	if (res.destroyed) return;
	res.writeHead(200, {
		"content-type": "application/json; charset=utf-8",
		"content-encoding": encoding,
		"content-length": body.byteLength,
		"x-content-type-options": "nosniff",
	});
	res.end(body);
}

/** Start a workspace host and return its bound URL and service handles. */
export async function createTomeServer(options: CreateServerOptions = {}): Promise<TomeServerInstance> {
	return startWorkspace(options);
}

type OwnerMount = { name: string; route: string; proof: string; bind: (phone: PhoneAccess) => void };
export function startOwnerHost(options: CreateServerOptions, owner: OwnerMount) {
	return startWorkspace(options, owner);
}

async function startWorkspace(options: CreateServerOptions, owner?: OwnerMount): Promise<TomeServerInstance> {
	requireSupportedNode();
	const host = options.host ?? "127.0.0.1";
	const hostname = isIPv6(host) ? `[${host}]` : host;
	const requestedPort = options.port ?? 4188;
	const dataDir = resolveDataDirectory(options.dataDir ?? join(homedir(), ".tome-workspace"));
	const modules = new HostModules(dataDir, options);
	const skillsDisabled = options.disabledExtensions?.includes("skills");
	const optional = optionalApps(dataDir, options);
	const apps = new AppExtensions(
		{ ...options, disabledApps: optional.disabled },
		[modules.app, ...builtinApps],
		modules,
	);
	options = apps.options;
	const { launch } = apps;
	const marker = join(dataDir, "isolated-workspaces");
	const isolate = options.isolateWorkspaces || existsSync(marker);
	if (isolate) requireIsolation(dataDir);
	const hiddenTools = new Set(options.disabledExtensions);
	if (isolate || !hasNamedTerminals()) hiddenTools.add("terminals");
	if (isolate) hiddenTools.add("machines");
	if (isolate && launch) throw new Error("Private folders require the built-in session launcher.");
	const management = !isolate && apps.usesBuiltin("modules") ? new DeviceWork() : undefined;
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
	let owners: WorkspaceOwners | undefined;
	let tailscale: TailscalePhone | undefined;
	let tunnel: WorkspaceTunnel | undefined;
	let history: ChatSync | undefined;
	let phoneServer: Server | undefined;
	const phoneTlsSockets = new Set<Socket>();
	let phonePort: number | undefined;
	let temporary: Awaited<ReturnType<typeof temporaryPhoneTunnel>> | undefined;
	if (options.temporaryPhoneEmail && options.phone) throw new Error("Choose one phone connection.");

	let stopPolicy: (() => void) | undefined;
	let stopListening: (() => Promise<void>) | undefined;
	let closing: Promise<void> | undefined;
	function close(): Promise<void> {
		let drained: Promise<void> | undefined;
		closing ??= closeInOrder([
			() => stopPolicy?.(),
			() => guestLinks?.close(),
			() => tailscale?.close(),
			// Stop accepting reconnects before closing clients, then drain before closing storage.
			() => {
				drained = stopListening?.();
			},
			() => owners?.close(),
			() => management?.close(),
			() => apps.close(),
			() => modules.close(),
			() => history?.close(),
			() => tunnel?.close(),
			() => temporary?.close(),
			() => phone?.close(),
			() => auth?.close(),
			() => events?.close(),
			() => computer?.close(),
			() => mcp?.close(),
			() => drained,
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

		db = await TomeDb.open(dataDir, isolate, undefined, {
			plugins: apps.plugins,
			...(options.policyFile && { policyFile: options.policyFile }),
			...(options.shortcutsFile && { shortcutsFile: options.shortcutsFile }),
		});
		const workspaceKey = await openHostKey(db.sqlite, dataDir);
		const secrets = new SecretBox(workspaceKey);
		db.ssh.unlock(secrets);
		events = new EventHub();
		const credentials = new SqliteCredentialStore(db.sqlite, secrets);

		const activeEvents = events;
		stopPolicy = db.policy.watch(() => activeEvents.emit({ type: "settings.updated" }));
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

		mcp = new McpManager({
			db,
			secrets,
			onCatalogChange: (appId) => activeEvents.emit({ type: "app.catalog", appId }),
		});
		const a2a = new A2aManager({ db, secrets });
		const previews = appPreviews(db, { events });
		runtime = new WorkspaceRuntime({
			workspaceGuide: workspaceGuide(apps, options.backgroundHost),
			...(management && { management }),
			db,
			auth,
			computer,
			mcp,
			a2a,
			events,
			...(options.maxSubagentDepth !== undefined && { maxSubagentDepth: options.maxSubagentDepth }),
			git: apps.usesBuiltin("git") && apps.usesBuiltin("projects"),
			...(apps.usesBuiltin("computer") && apps.usesBuiltin("preview") && { preview: previews }),
			...(sessionWorkers && {
				session: {
					kind: "host",
					files: modules.files,
					launch: launch ?? localSessionLauncher(workspaceKey),
					...(!launch && {
						checkIdleModules: (files: readonly string[], contract: string) =>
							checkLocalModules(dataDir, isolate, files, contract),
					}),
				},
			}),
			...(options.disabledExtensions !== undefined && { disabledExtensions: options.disabledExtensions }),
		});
		const services = { db, auth, computer, mcp, a2a, runtime };
		const { db: liveDb, auth: liveAuth, computer: liveComputer, mcp: liveMcp, runtime: liveRuntime } = services;
		mcp.setOnToolsChanged(() => liveRuntime.syncMcpTools());
		if (apps.usesBuiltin("connections")) await mcp.init();
		if (options.uiExtensions) liveRuntime.reloadUiExtensions(options.uiExtensions);
		if (isolate && !existsSync(marker)) writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
		const context = {
			...services,
			previews,
			events,
			secrets,
			options,
			objects: {
				presence: apps.presence,
				invalidate: apps.invalidate,
				catalog: apps.catalog.bind(apps),
				registry: apps.registry.bind(apps),
				registryReport: apps.registryReport.bind(apps),
				pluginData: apps.pluginData.bind(apps),
			},
		};
		const changeFeature = featureControl(context, apps, optional, hiddenTools);
		management?.start({ context, apps, modules, features: optional.apps, switchFeature: changeFeature, hiddenTools });
		await modules.init(context, apps.usesBuiltin("modules"), apps);
		await management?.sharingChanged();
		const requestAuth = new RequestAuth(
			devMode
				? ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4188", "http://127.0.0.1:4188"]
				: [],
		);
		const webDistDir = options.webDistDir === undefined ? resolve(process.cwd(), "web/dist") : options.webDistDir;

		if (!owner && !options.temporaryPhoneEmail) {
			owners = new WorkspaceOwners(liveDb.sqlite, dataDir, () => phone, {
				webDistDir,
				isolateWorkspaces: isolate,
				...(options.maxSubagentDepth !== undefined && { maxSubagentDepth: options.maxSubagentDepth }),
				...(options.disabledExtensions && { disabledExtensions: options.disabledExtensions }),
				...(options.disabledApps && { disabledApps: options.disabledApps }),
				...(options.policyFile && { policyFile: resolve(options.policyFile) }),
				...(options.shortcutsFile && { shortcutsFile: resolve(options.shortcutsFile) }),
				...(options.sessionWorkers && { sessionWorkers: true }),
			});
		}
		await apps.start(context, modules.services());
		await syncSharingRoles(liveDb.sqlite, sharingRolePolicy(apps.plugins));
		apps.subscribe(() => activeEvents.emit({ type: "services.updated" }));
		async function agentCard(baseUrl: string, current: boolean) {
			const [agents, skills] = await Promise.all([
				liveDb.listAgents(false),
				!apps.usesBuiltin("skills") || skillsDisabled ? [] : liveDb.skills.list(),
			]);
			return a2a.buildAgentCard(baseUrl, agents, skills, current);
		}

		const sharedPreviews = () => (apps.usesBuiltin("preview") && apps.usesBuiltin("computer") ? previews : undefined);
		const privateSharing = () =>
			options.phone?.sharing || (tailscale?.settings.status === "connected" && tailscale.settings.sharing);
		const serveGuestRequest = async ({ req, res, url, method }: ApiRequest, origin: string) => {
			const path = url.pathname;
			if (req.method === "GET" && path === "/assets/widget.html") {
				serveWidgetFrame(res);
				return true;
			}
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
				const request = { req, res, url, method };
				await serveGuestUpdates(request, activeEvents, async (wait) => {
					const roles = sharingRolePolicy(apps.plugins);
					await syncSharingRoles(liveDb.sqlite, roles);
					const active = online.owns(path)
						? online.origin === origin
						: privateSharing() && phone?.origin === origin;
					if (closing || !active) throw new HttpError(401, "Access ended. Ask the owner for a new invitation.");
					return apps.withResources((resources) =>
						guestDiscussion(
							request,
							liveDb.sqlite,
							liveRuntime,
							liveDb.attachmentsDir,
							apps.usesBuiltin("notes"),
							resources,
							sharedPreviews(),
							wait,
							apps,
							roles,
							origin,
							online,
						),
					);
				});
				return true;
			}

			return false;
		};
		const online = new GuestLinks(liveDb.sqlite, serveGuestRequest, () =>
			activeEvents.emit({ type: "settings.updated" }),
		);
		guestLinks = online;
		await online.revokeTemporaryMembers();
		const sharingEnabled = () => privateSharing() || !!online.origin;
		const phoneReady = () =>
			Boolean(
				phone && (!temporary || temporary.active()) && (!tailscale || tailscale.settings.status === "connected"),
			);

		const handleApi = async (
			req: IncomingMessage,
			res: ServerResponse,
			url: URL,
			session?: DeviceSession,
		): Promise<void> => {
			const device = session?.device;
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
				await handleConnectionRequest({ req, res, url, method }, liveMcp, a2a, liveRuntime);
				return;
			}
			if (!device && !requestAuth.hasValidToken(req)) {
				throw new HttpError(401, "Missing or invalid tome session token.");
			}
			if (/^\/api\/channels\/[^/]+\/sharing(?:\/|$)/.test(path)) {
				if (!sharingEnabled()) throw new HttpError(404, "Sharing is disabled.");
				const roles = sharingRolePolicy(apps.plugins);
				await syncSharingRoles(liveDb.sqlite, roles);
				const channelId = await apps.withResources((resources) =>
					ownerDiscussion(
						{ req, res, url, method },
						liveDb.sqlite,
						privateSharing() ? phone?.origin : undefined,
						liveRuntime,
						resources,
						sharedPreviews(),
						online,
						roles,
					),
				);
				if (channelId) {
					await management?.sharingChanged();
					activeEvents.emit({ type: "discussion.updated", channelId });
				}
				return;
			}
			if (path === "/api/device-owners" || path.startsWith("/api/device-owners/")) {
				if (device || !owners)
					throw new HttpError(403, "Only the computer administrator can manage workspace owners.");
				await owners.manage({ req, res, url, method }, phoneReady() && phone ? phone.origin : null);
				return;
			}
			if (path === "/api/devices" || path.startsWith("/api/devices/")) {
				if (device) throw new HttpError(403, "Manage paired devices on the host.");
				if (path === "/api/devices/sign-outs" && method === "POST") {
					if (!phone?.linked) throw new HttpError(409, "Enroll this host in a machine group.");
					const input = parseSchema(SignOutActionSchema, await readJsonBody(req, 2048));
					sendJson(res, 200, await phone.linked.manage(input));
					if (input.action !== "offers") activeEvents.emit({ type: "settings.updated" });
				} else if (path === "/api/devices/network" && (method === "GET" || method === "POST")) {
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
							history,
						),
					);
				} else if (path === "/api/devices/programs" && method === "GET") {
					const suffix = process.platform === "win32" ? ".exe" : "";
					sendJson(res, 200, {
						tailscale: Boolean(findOnPath([`tailscale${suffix}`])),
						cloudflared: Boolean(findOnPath([`cloudflared${suffix}`])),
					});
				} else if (path === "/api/devices" && method === "GET") {
					const origin = phoneReady() && phone ? phone.origin : null;
					sendJson(res, 200, {
						...(await deviceSettings(liveDb.sqlite, origin, tunnel?.settings)),
						...(await phone?.linked?.settings()),
						...(temporary ? { temporary: true } : {}),
						...(online.origin ? { guestLinks: true } : {}),
						...(privateSharing() ? { privateSharing: true } : {}),
						...(tailscale ? { tailscale: tailscale.settings } : {}),
					});
				} else if (path === "/api/devices/guest-links" && (method === "POST" || method === "DELETE")) {
					if (method === "POST") await online.start();
					else await online.close();
					activeEvents.emit({ type: "settings.updated" });
					sendJson(res, 200, { enabled: !!online.origin });
				} else if (path === "/api/devices/tailscale" && method === "POST") {
					if (!tailscale) throw new HttpError(409, "A phone connection is already configured on this host.");
					const action = parseSchema(TailscaleActionSchema, await readJsonBody(req, 1024));
					if (
						"requestOperator" in action &&
						!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")
					)
						throw new HttpError(403, "Request Tailscale access on the host.");
					await tailscale.update(action);
					activeEvents.emit({ type: "settings.updated" });
					sendJson(res, 200, tailscale.settings);
				} else if (path === "/api/devices/tunnel" && method === "POST") {
					if (!tunnel) throw new HttpError(409, "Configure the gateway on the host first.");
					await tunnel.update(parseSchema(TunnelActionSchema, await readJsonBody(req, 8192)));
					sendJson(res, 200, tunnel.settings);
				} else if (path === "/api/devices/pair" && method === "POST") {
					if (!phone || !phoneReady()) throw new HttpError(409, "Phone access is not configured.");
					const mode = url.searchParams.get("method") ?? "code";
					if (mode !== "link" && mode !== "code") throw new HttpError(400, "Choose a pairing code or link.");
					if (mode === "link" && !owners) throw new HttpError(403, "Use a private connection for a device link.");
					sendJson(res, 201, await phone.issuePass(mode === "link"), { "cache-control": "no-store" });
				} else if (path === "/api/devices/pair" && method === "DELETE") {
					await cancelPairing(liveDb.sqlite, url.searchParams.get("expiresAt"));
					sendJson(res, 200, { ok: true });
				} else if (method === "PATCH" && /^\/api\/devices\/[a-f0-9-]{36}$/.test(path)) {
					const id = path.slice(path.lastIndexOf("/") + 1);
					const { administration } = parseSchema(administrationChange, await readJsonBody(req, 1024));
					await changeAdministration(liveDb.sqlite, id, administration);
					phone?.updateObjects(id, administration);
					activeEvents.emit({ type: "settings.updated" });
					sendJson(res, 200, { ok: true });
				} else if (method === "DELETE" && /^\/api\/devices\/[a-f0-9-]{36}$/.test(path)) {
					const id = path.slice(path.lastIndexOf("/") + 1);
					if (phone) await phone.revoke(id);
					else await forgetDevice(liveDb.sqlite, id);
					sendJson(res, 200, { ok: true });
				} else throw new HttpError(404, "Device operation not found.");
				return;
			}
			const managementRoute = /^\/api\/channels\/([^/]+)\/device-work$/.exec(path);
			if (managementRoute?.[1]) {
				if (!management && !device && method === "GET") {
					sendJson(res, 200, { available: false, granted: false, changes: [] });
					return;
				}
				if (!management) throw new HttpError(403, "Work on this device is unavailable on this host.");
				await management.handle(managementRoute[1], { req, res, url, method, ...(device && { device }) });
				return;
			}
			if (path === "/api/optional-apps" && (method === "GET" || method === "POST")) {
				if (device) throw new HttpError(403, "Manage application services on the host.");
				if (method === "POST") await changeFeature(await readJsonBody(req, 1024));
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
						liveDb.approvals.list({ status: "pending" }),
						apps.usesBuiltin("connections") ? liveMcp.listServers() : [],
						apps.usesBuiltin("connections") ? a2a.listPeers() : [],
						liveDb.listActiveSubagents(),
					]);
				await sendBootstrap(res, {
					settings: readSchema(UserSettingsSchema, settings),
					...(session && { administration: session.administration }),
					...((liveDb.policy.file || liveDb.policy.installation || liveDb.policy.plugins.available) && {
						managedPolicy: await liveDb.managedPolicy(),
					}),
					catalogue,
					providerCatalog: liveAuth.providerCatalog,
					disabledApps: options.disabledApps ?? [],
					...(!device && options.backgroundHost ? { backgroundHost: options.backgroundHost } : {}),
					...(!device &&
						options.appExtensions?.some((app) => app.name === "source-updates") && { sourceUpdates: true }),
					...(!device && options.appExtensions?.some((app) => app.name === "installation")
						? { managedInstallation: true }
						: {}),
					...(sharingEnabled() ? { discussions: await sharedChannels(liveDb.sqlite) } : {}),
					shellTools: liveRuntime.shellTools,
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
				});
				return;
			}

			if (path.startsWith("/api/plugins/")) {
				if (device) throw new HttpError(403, "Use application services on the host.");
				// The host has already checked the local address, browser origin and owner token.
				const origin = url.origin;
				fetchListener(origin, apps.http({ origin, authenticate: () => ({}) }))(req, res);
				return;
			}
			if (await apps.handle({ req, res, url, method, ...session })) return;
			throw new HttpError(404, `Unknown API route: ${method} ${path}`);
		};

		const serve = (req: IncomingMessage, res: ServerResponse, session?: DeviceSession): void => {
			const device = session?.device;
			const callbackPath = req.url?.split("?", 1)[0];
			const googleCallback = callbackPath === "/google-workspace-callback";
			const callback = req.method === "GET" && (googleCallback || callbackPath === "/app-sign-in-callback");
			if (apps.usesBuiltin("connections") && !device && callback && req.url && requestAuth.isHostAllowed(req)) {
				const query = new URL(req.url, "http://127.0.0.1").searchParams;
				const signIn = googleCallback ? liveMcp.google.finish(query) : liveMcp.oauth.finish(query);
				void signIn
					.then(async (id) => {
						await liveMcp.credentialsChanged(id);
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
						if (!canSendError(res)) return;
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
				url = new URL(req.url ?? "/", `http://${req.headers.host || `${hostname}:${requestedPort}`}`);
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
				const baseUrl =
					device && phone ? phone.origin : `http://${req.headers.host || `${hostname}:${requestedPort}`}`;
				void agentCard(baseUrl, currentCard)
					.then((card) => sendJson(res, 200, card))
					.catch(() => {
						if (canSendError(res)) sendJson(res, 500, { error: "Agent card unavailable." });
					});
				return;
			}
			if (url.pathname.startsWith("/api/")) {
				void handleApi(req, res, url, session).catch((error: unknown) => {
					if (!canSendError(res)) return;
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
				if (canSendError(res)) {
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

		// Leave time for workers to stop within the desktop host's five-second deadline.
		stopListening = () =>
			closeHttp(phoneServer ? [server, phoneServer] : [server], {
				graceMs: 1500,
				sockets: phoneTlsSockets,
				upgrades: wss,
			});

		const attachWebSockets = socketHandler({
			wss,
			apps,
			db,
			runtime,
			computer,
			requestAuth,
			events,
			isolate,
			terminalsDisabled: hiddenTools.has("terminals"),
			dataDir,
		});
		attachWebSockets(server);
		const startPhone = async (privateOrigin?: string) => {
			// A previous listener may have shut down before it could invalidate its code.
			if (privateOrigin) await clearPairing(liveDb.sqlite);
			const remote = options.phone?.tls
				? secureServer({ ...options.phone.tls, minVersion: "TLSv1.3", handshakeTimeout: 10000 })
				: createServer();
			phoneServer = remote;
			if (options.phone?.tls || owners) {
				// HTTP shutdown cannot see TLS handshakes or upgrades proxied to another workspace.
				remote.on("connection", (socket) => {
					phoneTlsSockets.add(socket);
					socket.once("close", () => phoneTlsSockets.delete(socket));
				});
			}
			const starting = (_req: IncomingMessage, res: ServerResponse) => {
				res.writeHead(503, { connection: "close" });
				res.end();
			};
			remote.on("request", starting);
			phonePort = await listenHttp(
				remote,
				"127.0.0.1",
				privateOrigin || options.temporaryPhoneEmail ? 0 : (options.phone?.port ?? 4189),
			);

			let config: PhoneOptions | undefined = privateOrigin ? { origin: privateOrigin } : options.phone;
			if (options.temporaryPhoneEmail) {
				const { temporaryPhoneTunnel } = await import("../../plugins/devices/server/phone-tunnel.js");
				temporary = await temporaryPhoneTunnel(phonePort, options.temporaryPhoneEmail);
				config = { origin: temporary.origin };
			}
			if (!config) throw new Error("Phone listener unavailable.");
			const access = await PhoneAccess.open(
				liveDb.sqlite,
				secrets,
				config,
				undefined,
				owner,
				options.phone?.tunnel ? () => tunnel?.network : undefined,
			);
			owner?.bind(access);
			phone = access;
			remote.off("request", starting);
			remote.on("request", (req: IncomingMessage, res: ServerResponse) => {
				void (async () => {
					const url = new URL(req.url ?? "/", access.origin);
					const path = url.pathname;
					if (
						(req.method === "GET" || req.method === "HEAD") &&
						[
							"/tome.webmanifest",
							"/phone-worker.js",
							"/tome-icon.png",
							"/tome-icon-512.png",
							"/offline.html",
							"/offline.css",
							"/offline.js",
						].includes(path)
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
								access.linked,
								history,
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
							} else await handleConnectionRequest({ req, res, url, method: "POST" }, liveMcp, a2a, liveRuntime);
							return;
						}
					}
					if (online.owns(path)) throw new HttpError(404, "Guest link unavailable.");
					if (owners && path === "/pair-device" && req.method === "GET") {
						pairingPage(res, "link");
						return;
					}
					if (
						privateSharing() &&
						(await serveGuestRequest({ req, res, url, method: req.method ?? "GET" }, access.origin))
					)
						return;
					if (
						owners &&
						access.originAllowed(req) &&
						(await owners.serve({ req, res, url, method: req.method ?? "GET" }, access.origin))
					)
						return;
					const session = await access.authorize(req, res, path, !!owners);
					if (session) serve(req, res, session);
				})().catch((error: unknown) => {
					if (canSendError(res))
						sendJson(res, error instanceof HttpError ? error.status : 500, {
							error: error instanceof HttpError ? error.message : "Phone connection failed.",
						});
				});
			});
			attachWebSockets(remote, access, owners);
			if (options.phone?.tunnel) {
				const { WorkspaceTunnel } = await import("../../plugins/devices/server/workspace-tunnel.js");
				tunnel = new WorkspaceTunnel(options.phone.tunnel, access.origin, phonePort, options.phone.tls?.cert);
				const { openChatSync } = await import("../../plugins/devices/server/chat-sync.js");
				history = await openChatSync(liveDb, liveRuntime, () => tunnel?.network, activeEvents);
			}
			access.linked?.start();
			access.notifications.start();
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
				const stopped = closeHttp([listener], { sockets: phoneTlsSockets });
				listener.closeAllConnections();
				await closeInOrder([() => access?.close(), () => stopped, () => clearPairing(liveDb.sqlite)]);
			});
			tailscale.restore();
		}
		const boundPort = owner ? 0 : await listenHttp(server, host, requestedPort);
		if (owners) void owners.restore().catch(() => process.emitWarning("Could not restore personal workspaces."));
		for (const name of new Set(["127.0.0.1", "localhost", "[::1]", hostname])) {
			const address = new URL(`http://${name}:${boundPort}`);
			requestAuth.addAllowedOrigin(address.origin);
			requestAuth.addAllowedHost(address.host);
		}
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
			url: new URL(`http://${hostname}:${boundPort}`).origin,
			token: requestAuth.token,
			...services,
			async readyForRestart() {
				if (closing || (owners && !(await owners.idle()))) return false;
				const { busy, waiting } = await liveRuntime.getBusySets();
				return !closing && !busy.size && !waiting.size && liveRuntime.readyForPluginChange;
			},
			reloadApp: (extension, options) => apps.reload(extension, options),
			reloadUiExtensions(extensions) {
				liveRuntime.reloadUiExtensions(extensions);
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
