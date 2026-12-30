import { createServer as createHttps } from "node:https";
import { createServer as createTls } from "node:tls";
import { createServer as createTcp, type Server, type Socket } from "node:net";
import { once } from "node:events";
import { WebSocketServer, type WebSocket } from "ws";
import { bridge, heartbeatMs, hostname } from "./transport.ts";
import { readFileSync } from "node:fs";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { routeMachines } from "./network.ts";
import { digest, record, redeem } from "./grants.ts";

type HostRegistration = {
	control: WebSocket;
	connections: Map<string, Socket>;
	pending: Set<string>;
	alive: boolean;
	valid: () => boolean;
};

export interface RelayOptions {
	dir: string;
	cert: string;
	key: string;
	bind: string;
	port: number;
	control: number;
	passthrough?: string;
}

export interface RelayServer {
	readonly port: number;
	readonly control: number;
	refresh(): void;
	close(): Promise<void>;
}

export async function serveRelay(options: RelayOptions): Promise<RelayServer> {
	if (options.passthrough !== undefined && hostname(`https://${options.passthrough}`) !== options.passthrough)
		throw new Error("Use a passthrough hostname without a port.");
	const tls = { cert: readFileSync(options.cert), key: readFileSync(options.key), handshakeTimeout: 10000 };
	const links = new Map<string, HostRegistration>();
	const web = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false });
	let port = 0;
	const uplink = createHttps(tls, (req, res) => {
		if (!options.passthrough && req.url?.startsWith("/network") && !req.headers.origin) {
			routeMachines(req, res, options.dir, (name) => links.get(name)?.valid() ?? false, {
				port,
				ca: tls.cert,
				host: options.bind === "0.0.0.0" ? "127.0.0.1" : options.bind,
			});
			return;
		}
		const joining = req.url === "/join" && !options.passthrough;
		if (req.method === "POST" && (joining || (req.url === "/enroll" && options.passthrough)) && !req.headers.origin) {
			const code = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
			const origin = req.headers["x-tome-origin"];
			let token: string | undefined;
			if (code && typeof origin === "string") {
				try {
					if (joining || hostname(origin) === options.passthrough)
						token = redeem(options.dir, origin, code, joining);
				} catch (error) {
					if (
						!(error instanceof Error && "code" in error && error.code === "ENOENT") &&
						!(error instanceof TypeError)
					) {
						res.writeHead(503).end();
						return;
					}
				}
			}
			res.writeHead(token ? 200 : 403, { "cache-control": "no-store" });
			res.end(token);
			return;
		}
		res.writeHead(404);
		res.end();
	});
	const { passthrough } = options;
	const phone = passthrough
		? createTcp({ pauseOnConnect: true }, (socket) => route(socket, passthrough))
		: createTls(tls, (socket) =>
				route(socket, "servername" in socket && typeof socket.servername === "string" ? socket.servername : ""),
			);
	function route(socket: Socket, name: string) {
		socket.on("error", () => socket.destroy());
		let link = links.get(name);
		if (link && !link.valid()) {
			disconnect(name, link);
			link = undefined;
		}
		if (!link || link.connections.size >= 64) {
			if (options.passthrough) {
				socket.destroy();
				return;
			}
			socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", () =>
				socket.destroy(),
			);
			return;
		}
		const id = randomUUID();
		socket.pause();
		link.connections.set(id, socket);
		link.pending.add(id);
		socket.once("close", () => {
			link.pending.delete(id);
			link.connections.delete(id);
		});
		socket.setTimeout(10000, () => socket.destroy());
		link.control.send(id);
	}
	function disconnect(name: string, link: HostRegistration) {
		if (links.get(name) !== link) return;
		links.delete(name);
		link.control.terminate();
		for (const stream of link.connections.values()) stream.destroy();
	}
	uplink.on("upgrade", (request, socket, head) => {
		socket.on("error", () => socket.destroy());
		const origin = request.headers["x-tome-origin"];
		const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
		if (typeof origin !== "string" || !token || request.headers.origin) {
			socket.destroy();
			return;
		}
		const hash = digest(origin, token);
		const valid = () => {
			try {
				return timingSafeEqual(readFileSync(record(options.dir, origin)), hash);
			} catch {
				return false;
			}
		};
		if (!valid()) {
			socket.destroy();
			return;
		}
		const name = hostname(origin);
		if (
			(options.passthrough && name !== options.passthrough) ||
			Boolean(options.passthrough) !== (request.headers["x-tome-tls"] === "host")
		) {
			socket.destroy();
			return;
		}
		let existing = links.get(name);
		if (existing && !existing.valid()) {
			disconnect(name, existing);
			existing = undefined;
		}
		const id = request.url?.match(/^\/stream\/([a-f0-9-]{36})$/)?.[1];
		const client = id && existing?.pending.has(id) ? existing.connections.get(id) : undefined;
		if (request.url === "/host" && existing) {
			// Only a verified host may learn that its address is already occupied.
			socket.end(
				`HTTP/1.1 409 Conflict\r\nRetry-After: ${heartbeatMs / 1000}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
				() => socket.destroy(),
			);
			return;
		}
		if (!client && request.url !== "/host") {
			socket.destroy();
			return;
		}
		web.handleUpgrade(request, socket, head, (ws) => {
			ws.on("error", () => ws.terminate());
			if (client && id && existing) {
				existing.pending.delete(id);
				client.setTimeout(0);
				bridge(client, ws);
				return;
			}
			const link: HostRegistration = { control: ws, connections: new Map(), pending: new Set(), alive: true, valid };
			links.set(name, link);
			ws.on("pong", () => {
				link.alive = true;
			});
			ws.once("close", () => disconnect(name, link));
		});
	});
	const sockets = new Set<Socket>();
	const listen = async (server: Server, port: number) => {
		server.on("connection", (socket) => {
			sockets.add(socket);
			socket.once("close", () => sockets.delete(socket));
		});
		server.listen(port, options.bind);
		await once(server, "listening");
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("No TCP port for relay");
		return address.port;
	};
	async function shutdown() {
		for (const ws of web.clients) ws.terminate();
		for (const [name, link] of links) disconnect(name, link);
		for (const socket of sockets) socket.destroy();
		await Promise.all([phone, uplink].map((server) => new Promise<void>((done) => server.close(() => done()))));
		web.close();
	}
	let control: number;
	try {
		control = await listen(uplink, options.control);
		port = await listen(phone, options.port);
	} catch (error) {
		await shutdown();
		throw error;
	}
	function refresh(heartbeat = false) {
		for (const [name, link] of links) {
			if (!link.valid() || (heartbeat && !link.alive)) disconnect(name, link);
			else if (heartbeat) {
				link.alive = false;
				link.control.ping();
			}
		}
	}
	const timer = setInterval(() => refresh(true), heartbeatMs);
	return {
		port,
		control,
		refresh,
		async close() {
			clearInterval(timer);
			await shutdown();
		},
	};
}
