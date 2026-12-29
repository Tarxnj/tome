import { once } from "node:events";
import { WebSocketServer } from "ws";
import { connectObjects, objectInbox, serveObjects, socketChannel, type ObjectHost } from "@tome/kit/objects";

export function objectLink<P>(host: ObjectHost<P>, principal: P) {
	const client = objectInbox((frame) => server.receive(structuredClone(frame)));
	const server = objectInbox((frame) => client.receive(structuredClone(frame)));
	serveObjects(host.connect(principal), server);
	return connectObjects(client);
}

export async function socketLink<P>(host: ObjectHost<P>, principal: P, onFrame?: (binary: boolean) => void) {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0, maxPayload: 2 * 1024 * 1024 });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw Error("Missing socket port.");
	server.on("connection", (socket) => {
		if (onFrame) socket.on("message", (_data, binary) => onFrame(binary));
		serveObjects(host.connect(principal), socketChannel(socket));
	});
	const socket = new WebSocket(`ws://127.0.0.1:${address.port}`);
	await new Promise<void>((resolve, reject) => {
		socket.addEventListener("open", () => resolve(), { once: true });
		socket.addEventListener("error", reject, { once: true });
	});
	const link = connectObjects(socketChannel(socket));
	return {
		link,
		async close() {
			link.close();
			for (const peer of server.clients) peer.terminate();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}
