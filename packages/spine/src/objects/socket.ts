import { heartbeatFrame } from "../transport/heartbeat.ts";
import { parseJson } from "../json.ts";
import type { ObjectChannel } from "./channel.ts";

interface ObjectSocket {
	readonly readyState: number;
	readonly bufferedAmount: number;
	addEventListener(type: "message", listener: (message: { data: unknown }) => void): void;
	addEventListener(type: "close" | "error", listener: () => void): void;
	removeEventListener(type: "message", listener: (message: { data: unknown }) => void): void;
	removeEventListener(type: "close" | "error", listener: () => void): void;
	send(text: string): void;
	close(): void;
}

/** Take ownership of one open text WebSocket after authentication. Set a matching payload limit on the server. */
export function socketChannel(
	socket: ObjectSocket,
	{ maxBytes = 4 * 1024 * 1024, heartbeat = false } = {},
): ObjectChannel {
	if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError("Invalid socket message limit.");
	if (socket.readyState !== 1) throw new Error("Open the socket before attaching it.");
	const closed = new AbortController();
	const stop = () => closed.abort();
	const encoder = new TextEncoder();
	const fits = (text: string, pending = 0) =>
		text.length <= maxBytes && encoder.encode(text).byteLength + pending <= maxBytes;
	return {
		signal: closed.signal,
		send(frame) {
			const text = JSON.stringify(frame);
			if (socket.readyState !== 1 || !fits(text, socket.bufferedAmount))
				throw new Error("Socket unavailable or full.");
			socket.send(text);
		},
		subscribe(listener) {
			const message = ({ data }: { data: unknown }) => {
				if (typeof data !== "string" || !fits(data)) return stop();
				if (heartbeat && data === heartbeatFrame) return;
				try {
					listener(parseJson(data));
				} catch {
					stop();
				}
			};
			socket.addEventListener("message", message);
			socket.addEventListener("close", stop);
			socket.addEventListener("error", stop);
			if (socket.readyState !== 1) stop();
			return () => {
				socket.removeEventListener("message", message);
				socket.removeEventListener("close", stop);
				socket.removeEventListener("error", stop);
				stop();
				socket.close();
			};
		},
	};
}
