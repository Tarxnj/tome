import { connectSocket, type SocketHandlers } from "@tome/spine/client";
import { ensureSessionToken, isPairedDevice } from "./session-token.js";

export function connectSessionSocket(path: string, handlers: SocketHandlers) {
	return connectSocket(async (refresh, signal) => {
		const token = await ensureSessionToken(refresh);
		if (signal.aborted || (!token && !isPairedDevice())) return;
		const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
		const socket = new WebSocket(`${proto}//${window.location.host}${path}`, token ? [`tome-token.${token}`] : []);
		socket.binaryType = "arraybuffer";
		return socket;
	}, handlers);
}
