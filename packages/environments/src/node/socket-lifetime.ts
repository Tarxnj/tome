import type { Socket } from "node:net";

/** Keep an abandoned handshake from holding the service open. Streaming callers clear the timeout on attach. */
export function closeOnSocketFailure(socket: Socket, timeoutMs?: number) {
	const close = () => socket.destroy();
	socket.on("error", close);
	if (timeoutMs !== undefined) socket.setTimeout(timeoutMs, close);
}
