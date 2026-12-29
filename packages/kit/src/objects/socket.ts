import { heartbeatFrame } from "../transport/heartbeat.ts";
import type { ObjectChannel } from "./channel.ts";
import { decodeObjectFrame, encodeObjectFrame } from "./values.ts";

export interface ObjectSocket {
	readonly readyState: number;
	readonly bufferedAmount: number;
	binaryType?: string;
	addEventListener(type: "message", listener: (message: { data: unknown }) => void): void;
	addEventListener(type: "close" | "error", listener: () => void): void;
	removeEventListener(type: "message", listener: (message: { data: unknown }) => void): void;
	removeEventListener(type: "close" | "error", listener: () => void): void;
	send(data: string | Uint8Array<ArrayBuffer>): void;
	close(): void;
}

export interface ObjectSocketOptions {
	/** Upper bound for a whole encoded frame and the number of bytes pending on the socket. Default 4 MiB. */
	maxBytes?: number;
	/** Accept heartbeat frames on a connection monitored by the host. */
	heartbeat?: boolean;
}

export function socketOptions({ maxBytes = 4 * 1024 * 1024, heartbeat = false }: ObjectSocketOptions) {
	if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError("Invalid socket message limit.");
	return { maxBytes, heartbeat };
}

/** Take ownership of one authenticated WebSocket. Set a matching payload limit on the server. */
export function socketChannel(socket: ObjectSocket, options: ObjectSocketOptions = {}): ObjectChannel {
	const { maxBytes, heartbeat } = socketOptions(options);
	if (socket.readyState !== 1) throw new Error("Open the socket before attaching it.");
	socket.binaryType = "arraybuffer";
	const closed = new AbortController();
	const stop = () => closed.abort();
	const encoder = new TextEncoder();
	return {
		signal: closed.signal,
		send(frame) {
			const data = encodeObjectFrame(frame, maxBytes);
			const size = typeof data === "string" ? encoder.encode(data).byteLength : data.byteLength;
			if (socket.readyState !== 1 || size + socket.bufferedAmount > maxBytes)
				throw new Error("Socket unavailable or full.");
			socket.send(data);
		},
		subscribe(listener) {
			const message = ({ data }: { data: unknown }) => {
				if (heartbeat && data === heartbeatFrame) return;
				try {
					listener(decodeObjectFrame(data, maxBytes));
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
