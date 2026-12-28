import { serveObjects, socketChannel } from "@tome/spine/objects";
import type { Server } from "node:http";
import type { WebSocketServer } from "ws";
import type { PhoneAccess } from "../../plugins/devices/server/phone-access.js";
import { chatTerminals } from "../../plugins/execution/server/terminals.js";
import type { AppContext, AppExtensions } from "../extensions/app-registry.js";
import type { RequestAuth } from "../security.js";
import { safeDecodeParam } from "@tome/spine/http";

export function socketHandler({
	wss,
	apps,
	db,
	runtime,
	computer,
	requestAuth,
	events,
	isolate,
	terminalsDisabled,
	dataDir,
}: Pick<AppContext, "db" | "runtime" | "computer" | "events"> & {
	wss: WebSocketServer;
	apps: AppExtensions;
	requestAuth: RequestAuth;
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
				if (url.pathname === "/ws/objects") {
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (device) access?.track(ws, device);
						if (ws.readyState !== ws.OPEN) return;
						events.monitor(ws, { heartbeat: url.searchParams.get("heartbeat") === "1" });
						if (ws.readyState !== ws.OPEN) return;
						serveObjects(apps.connectObjects(device ? { device } : {}), socketChannel(ws));
					});
					return;
				}
				if (url.pathname === "/ws/events") {
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (device) access?.track(ws, device);
						events.add(ws, {
							sequenced: url.searchParams.get("sequence") === "1",
							heartbeat: url.searchParams.get("heartbeat") === "1",
						});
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
					const agent = await db.getAgent(safeDecodeParam(termMatch[1]), chatId || channelId);
					if (!agent) {
						socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
						socket.destroy();
						return;
					}
					const named = url.searchParams.get("session");

					const remote = await runtime.remoteWorkspace(agent, chatId);
					let attach = remote?.attach;
					if (named) {
						if (
							remote ||
							isolate ||
							!apps.usesBuiltin("execution") ||
							terminalsDisabled ||
							!agent.enabledTools.includes("terminal") ||
							(await db.getChannel(chatId))?.agentId !== agent.id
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
						computer.attachTerminalSocket(
							agent.id,
							agent.workspaceDir,
							ws,
							named ? JSON.stringify([chatId, agent.workspaceDir, named]) : (remote?.session ?? channelId),
							attach,
						);
					});
					return;
				}
				const screenMatch = url.pathname.match(/^\/ws\/computers\/([^/]+)\/screen$/);
				if (screenMatch) {
					const agent = await db.getAgent(safeDecodeParam(screenMatch[1]));
					if (!agent) {
						socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
						socket.destroy();
						return;
					}
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (device) access?.track(ws, device);
						void computer.attachScreenSocket(agent.id, agent.workspaceDir, ws);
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
