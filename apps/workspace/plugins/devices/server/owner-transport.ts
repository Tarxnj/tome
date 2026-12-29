import { request as httpRequest, type IncomingMessage, type ServerResponse, type OutgoingHttpHeaders } from "node:http";
import type { Duplex } from "node:stream";
import { canSendError, sendJson } from "@tome/kit/http";
import { deviceCookieName } from "./phone-access.js";

export type OwnerTarget = { port: number; proof: string; token: string };
const allowed = [
	"accept",
	"accept-encoding",
	"accept-language",
	"content-length",
	"content-type",
	"content-encoding",
	"if-none-match",
	"if-modified-since",
	"range",
	"if-range",
	"origin",
	"prefer",
	"sec-fetch-dest",
	"sec-fetch-site",
	"sec-fetch-mode",
	"user-agent",
	"sec-websocket-key",
	"sec-websocket-version",
	"sec-websocket-extensions",
	"sec-websocket-protocol",
];
function request(req: IncomingMessage, target: OwnerTarget, upgrade = false) {
	const headers: OutgoingHttpHeaders = {
		"x-tome-owner-proxy": target.proof,
		cookie: `${deviceCookieName}=${target.token}`,
	};
	for (const key of allowed) if (req.headers[key] !== undefined) headers[key] = req.headers[key];
	if (upgrade) {
		headers.connection = "Upgrade";
		headers.upgrade = "websocket";
	}
	return httpRequest({
		host: "127.0.0.1",
		port: target.port,
		method: req.method,
		path: req.url,
		headers,
		agent: false,
	});
}

/** Forward streams to the assigned loopback listener without sending the host's cookies or tokens. */
export function serveOwner(req: IncomingMessage, res: ServerResponse, target: OwnerTarget) {
	if (res.destroyed) return;
	const upstream = request(req, target);
	res.once("close", () => upstream.destroy());
	upstream.on("error", () => {
		if (canSendError(res)) sendJson(res, 503, { error: "The owner workspace is unavailable." });
	});
	upstream.once("response", (source) => {
		const headers = { ...source.headers };
		delete headers.connection;
		delete headers["keep-alive"];
		delete headers["transfer-encoding"];

		source.on("error", () => res.destroy());
		if (res.destroyed) {
			source.destroy();
			return;
		}
		res.writeHead(source.statusCode ?? 502, headers);
		source.pipe(res);
	});
	req.on("error", () => upstream.destroy());
	req.pipe(upstream);
}

export function upgradeOwner(req: IncomingMessage, socket: Duplex, head: Buffer, target: OwnerTarget) {
	if (socket.destroyed) return;
	if (req.method !== "GET" || req.headers.upgrade?.toLowerCase() !== "websocket" || !req.url?.startsWith("/ws/")) {
		socket.destroy();
		return;
	}
	const upstream = request(req, target, true);
	const reject = () => {
		if (!socket.destroyed) socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
	};
	upstream.once("error", reject);
	socket.once("close", () => upstream.destroy());
	upstream.once("response", (response) => {
		response.resume();
		reject();
	});
	upstream.once("upgrade", (response, connection, initial) => {
		if (socket.destroyed) {
			connection.destroy();
			return;
		}
		let headers = "HTTP/1.1 101 Switching Protocols\r\n";
		for (let i = 0; i < response.rawHeaders.length; i += 2)
			headers += `${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`;
		socket.write(`${headers}\r\n`);
		if (initial.length) socket.write(initial);
		if (head.length) connection.write(head);
		socket.once("close", () => connection.destroy());
		connection.once("error", () => socket.destroy());
		connection.once("close", () => socket.destroy());
		socket.pipe(connection).pipe(socket);
	});
	upstream.end();
}
