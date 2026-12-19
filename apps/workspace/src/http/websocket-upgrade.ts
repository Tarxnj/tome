import type { Server } from "node:http";
import type { WebSocketServer } from "ws";
import type { PhoneAccess } from "../../plugins/devices/server/phone-access.js";
import { chatTerminals } from "../../plugins/execution/server/terminals.js";
import type { AppExtensions } from "../extensions/app-registry.js";
import type { TomeDb } from "../storage/database.js";
import type { WorkspaceRuntime } from "../workspace-runtime.js";
import type { RequestAuth } from "../security.js";
import type { ComputerManager } from "../../plugins/computer/server/browser-sessions.js";
import type { EventHub } from "./websocket-events.js";
import { safeDecodeParam } from "./http-body.js";

export function socketHandler({
	wss,
	apps,
	liveDb,
	liveRuntime,
	liveComputer,
	requestAuth,
	activeEvents,
	isolate,
	terminalsDisabled,
	dataDir,
}: {
	wss: WebSocketServer;
	apps: AppExtensions;
	liveDb: TomeDb;
	liveRuntime: WorkspaceRuntime;
	liveComputer: ComputerManager;
	requestAuth: RequestAuth;
	activeEvents: EventHub;
	isolate: boolean;
	terminalsDisabled: boolean;
	dataDir: string;
}) {
	return (listener: Server, access?: PhoneAccess) =>
		listener.on("upgrade", async (req, socket, head) => {
			socket.on("error", () => socket.destroy());
			try {
				const device = access?.originAllowed(req) ? await access.identify(req) : undefined;
				if (
					access
						? !device
						: !requestAuth.isHostAllowed(req) ||
							requestAuth.isCrossSiteFetch(req) ||
							!requestAuth.isOriginAllowed(req) ||
							!requestAuth.hasValidToken(req)
				) {
					socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
					socket.destroy();
					return;
				}
				const url = new URL(req.url ?? "/", "http://localhost");
				if (url.pathname === "/ws/events") {
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (device) access?.track(ws, device);
						activeEvents.add(ws);
					});
					return;
				}
				if (!apps.usesBuiltin("computer")) {
					socket.destroy();
					return;
				}
				const termMatch = url.pathname.match(/^\/ws\/computers\/([^/]+)\/terminal$/);
				if (termMatch) {
					const chatId = url.searchParams.get("channelId") ?? "";
					const channelId = isolate ? chatId : undefined;
					const agent = await liveDb.getAgent(safeDecodeParam(termMatch[1]), chatId || channelId);
					if (!agent) {
						socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
						socket.destroy();
						return;
					}
					const named = url.searchParams.get("session");

					const remote = await liveRuntime.remoteWorkspace(agent, chatId);
					let attach = remote?.attach;
					if (named) {
						if (
							remote ||
							isolate ||
							!apps.usesBuiltin("execution") ||
							terminalsDisabled ||
							!agent.enabledTools.includes("terminal") ||
							(await liveDb.getChannel(chatId))?.agentId !== agent.id
						) {
							socket.destroy();
							return;
						}
						const sessions = chatTerminals(dataDir, chatId, agent.workspaceDir);
						if (!(await sessions.list()).includes(named)) {
							socket.destroy();
							return;
						}
						attach = sessions.attach(named);
					}
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (device) access?.track(ws, device);
						liveComputer.attachTerminalSocket(
							agent.id,
							agent.workspaceDir,
							ws,
							named ? JSON.stringify([chatId, named]) : (remote?.session ?? channelId),
							attach,
						);
					});
					return;
				}
				const screenMatch = url.pathname.match(/^\/ws\/computers\/([^/]+)\/screen$/);
				if (screenMatch) {
					const agent = await liveDb.getAgent(safeDecodeParam(screenMatch[1]));
					if (!agent) {
						socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
						socket.destroy();
						return;
					}
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (device) access?.track(ws, device);
						void liveComputer.attachScreenSocket(agent.id, agent.workspaceDir, ws);
					});
					return;
				}
				socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
				socket.destroy();
			} catch {
				socket.destroy();
			}
		});
}
