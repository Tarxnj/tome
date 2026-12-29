import { STATUS_CODES, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { WebSocket, WebSocketServer } from "ws";
import type { AppExtensions } from "../extensions/app-registry.js";

/** Dispatch only after the local listener has verified the host, origin and owner token. */
export async function upgradePlugin(
	apps: AppExtensions,
	wss: WebSocketServer,
	req: IncomingMessage,
	socket: Duplex,
	head: Buffer,
) {
	const origin = new URL(`http://${req.headers.host}`).origin;
	const dispatch = apps.webSocket({ origin, authenticate: () => ({}) });
	const lifetime = new AbortController();
	const close = () => lifetime.abort();
	socket.once("close", close);
	try {
		const request = new Request(new URL(req.url ?? "/", origin), {
			method: req.method ?? "GET",
			signal: lifetime.signal,
		});
		const denied = await dispatch(
			request,
			(signal) =>
				new Promise<WebSocket>((resolve, reject) => {
					const stop = () => reject(signal.reason);
					signal.addEventListener("abort", stop, { once: true });
					wss.handleUpgrade(req, socket, head, (ws) => {
						signal.removeEventListener("abort", stop);
						if (signal.aborted) ws.terminate();
						else resolve(ws);
					});
				}),
		);
		if (denied && !socket.destroyed)
			socket.end(
				`HTTP/1.1 ${denied.status} ${STATUS_CODES[denied.status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
			);
	} finally {
		socket.off("close", close);
	}
}
