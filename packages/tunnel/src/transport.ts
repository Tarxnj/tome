import type { Socket } from "node:net";
import { createWebSocketStream, type WebSocket } from "ws";

export const heartbeatMs = 15_000;

export function bridge(socket: Socket, web: WebSocket) {
	const stream = createWebSocketStream(web);
	const close = () => {
		socket.destroy();
		stream.destroy();
	};
	socket.on("error", close);
	stream.on("error", close);
	socket.once("close", () => stream.destroy());
	stream.once("close", () => socket.destroy());
	socket.pipe(stream).pipe(socket);
}

export function hostname(origin: string) {
	const url = new URL(origin);
	if (
		url.protocol !== "https:" ||
		url.origin !== origin ||
		!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(url.hostname) ||
		/^[\d.]+$/.test(url.hostname)
	)
		throw new TypeError("Use an HTTPS hostname without a path.");
	return url.hostname;
}
