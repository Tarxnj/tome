import { connectSocket, type SocketHandlers } from "@tome/kit/client";
import { ensureSessionToken, isPairedDevice } from "./session-token.js";

const eventPath = "/ws/events?sequence=1&heartbeat=1";

export function connectSessionSocket(path: string | (() => string), handlers: SocketHandlers) {
	return connectSocket(
		(refresh, signal) => openSessionSocket(typeof path === "function" ? path() : path, refresh, signal),
		handlers,
	);
}
export async function openSessionSocket(path: string, refresh: boolean, signal: AbortSignal) {
	const token = await ensureSessionToken(refresh);
	if (signal.aborted || (!token && !isPairedDevice())) return;
	// A failed socket handshake hides the HTTP status. Only the host's pairing
	// challenge should discard a phone's draft and return it to the code screen.
	if (!token && refresh && path === eventPath) {
		const session = await fetch("/api/device-session", {
			cache: "no-store",
			mode: "same-origin",
			redirect: "error",
			signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
		});
		if (signal.aborted) return;
		if (session.status === 401 && session.headers.get("www-authenticate") === "TomeDevice") {
			window.location.replace("/");
			return;
		}
	}
	const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
	const socket = new WebSocket(`${proto}//${window.location.host}${path}`, token ? [`tome-token.${token}`] : []);
	socket.binaryType = "arraybuffer";
	return socket;
}

export function connectEventSocket(handlers: SocketHandlers) {
	return connectSocket((refresh, signal) => openSessionSocket(eventPath, refresh, signal), handlers, {
		heartbeat: true,
	});
}
