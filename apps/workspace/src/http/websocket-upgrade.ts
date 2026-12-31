import type { WorkspaceOwners } from "../../plugins/devices/server/owners.js";
import { upgradeOwner } from "../../plugins/devices/server/owner-transport.js";
import { workspaceObjectLimits } from "@tome/shared";
import { serveObjects, socketChannel } from "@tome/kit/objects";
import type { Server } from "node:http";
import type { WebSocket, WebSocketServer } from "ws";
import type { PhoneAccess } from "../../plugins/devices/server/phone-access.js";
import { finishTerminal, prepareRemoteTerminal } from "../../plugins/execution/server/remote-terminal.js";
import { chatTerminals } from "../../plugins/execution/server/terminals.js";
import { WorkspaceUnavailable } from "../../plugins/execution/server/remote-workspace.js";
import type { AppContext, AppExtensions } from "../extensions/app-registry.js";
import type { RequestAuth } from "../security.js";
import { HttpError, safeDecodeParam } from "@tome/kit/http";
import { upgradePlugin } from "./plugin-socket.js";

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
	return (listener: Server, access?: PhoneAccess, owners?: WorkspaceOwners) =>
		listener.on("upgrade", async (req, socket, head) => {
			socket.on("error", () => socket.destroy());
			const unauthorized = () => {
				socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
				socket.destroy();
			};
			try {
				if (owners && access?.originAllowed(req)) {
					const target = await owners.resolve(req, access.origin);
					if (target) {
						upgradeOwner(req, socket, head, target);
						return;
					}
				}
				const session = access?.originAllowed(req) ? await access.identify(req) : undefined;
				const device = session?.device;
				if (
					access
						? !device
						: !requestAuth.isHostAllowed(req) ||
							requestAuth.isCrossSiteFetch(req) ||
							!requestAuth.isOriginAllowed(req) ||
							!requestAuth.hasValidToken(req)
				)
					return unauthorized();
				const url = new URL(req.url ?? "/", "http://localhost");
				if (url.pathname === "/ws/objects") {
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (session) access?.track(ws, session.device, session.administration);
						if (ws.readyState !== ws.OPEN) return;
						events.monitor(ws, { heartbeat: url.searchParams.get("heartbeat") === "1" });
						if (ws.readyState !== ws.OPEN) return;
						serveObjects(apps.connectObjects(session ?? {}), socketChannel(ws, workspaceObjectLimits));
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
				if (url.pathname.startsWith("/api/plugins/")) {
					if (access) {
						socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
						return;
					}
					await upgradePlugin(apps, wss, req, socket, head);
					return;
				}
				if (!apps.usesBuiltin("computer")) {
					socket.destroy();
					return;
				}
				const openComputer = async (attach: (ws: WebSocket) => void) => {
					if (access && (await access.identify(req))?.device !== device) return unauthorized();
					wss.handleUpgrade(req, socket, head, (ws) => {
						if (session) access?.track(ws, session.device, session.administration);
						attach(ws);
					});
				};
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
					const offset = Number(url.searchParams.get("offset"));
					const resume =
						url.searchParams.get("stream") === "bytes"
							? {
									id: url.searchParams.get("instance"),
									offset: Number.isSafeInteger(offset) && offset >= 0 ? offset : 0,
								}
							: undefined;

					const remote = await runtime.remoteWorkspace(agent, chatId);
					if (
						named &&
						(isolate ||
							!apps.usesBuiltin("execution") ||
							terminalsDisabled ||
							!agent.enabledTools.includes("terminal") ||
							(await db.getChannel(chatId))?.agentId !== agent.id)
					) {
						socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
						return;
					}
					if (remote) {
						const attach = await prepareRemoteTerminal(
							{ db, computer, events },
							remote,
							agent,
							chatId,
							named,
							resume,
							session,
						);
						await openComputer(attach);
						return;
					}
					let attach: readonly string[] | undefined;
					if (named) {
						const sessions = chatTerminals(dataDir, chatId, agent.workspaceDir);
						if (!(await sessions.list()).includes(named)) {
							if (resume) await openComputer((ws) => finishTerminal(ws, "ended"));
							else socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
							return;
						}
						attach = sessions.attach(named);
					}
					await openComputer((ws) => {
						computer.attachTerminalSocket(
							agent.id,
							agent.workspaceDir,
							ws,
							named ? JSON.stringify([chatId, agent.workspaceDir, named]) : channelId,
							attach,
							resume,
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
					await openComputer((ws) => {
						void computer.attachScreenSocket(agent.id, agent.workspaceDir, ws);
					});
					return;
				}
				socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
				socket.destroy();
			} catch (error) {
				if (error instanceof WorkspaceUnavailable || (error instanceof HttpError && error.status === 403)) {
					socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
					return;
				}
				socket.destroy();
			}
		});
}
