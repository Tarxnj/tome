import { connectSocket, type SocketHandlers } from "@tome/spine/client";
import { ensureSessionToken, isPairedDevice } from "./session-token.js";

const eventPath = "/ws/events?sequence=1&heartbeat=1";

export function connectSessionSocket(path: string, handlers: SocketHandlers) {
	return connectSocket(async (refresh, signal) => {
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
	}, handlers);
}

export function connectEventSocket(handlers: SocketHandlers) {
	let deadline: ReturnType<typeof setTimeout> | undefined;
	function start(replacing = false) {
		return connectSessionSocket(eventPath, {
			opened: (socket, retried) => handlers.opened(socket, replacing || retried),
			message(event) {
				if (event.data !== '{"heartbeat":1}') return handlers.message(event);
				clearTimeout(deadline);
				// Browsers hide control frames. Allow two host ping periods before replacing a silent connection.
				deadline = setTimeout(() => {
					stop();
					stop = start(true);
					handlers.disconnected();
				}, 50_000);
			},
			disconnected() {
				clearTimeout(deadline);
				handlers.disconnected();
			},
		});
	}
	let stop = start();
	return () => {
		clearTimeout(deadline);
		stop();
	};
}
