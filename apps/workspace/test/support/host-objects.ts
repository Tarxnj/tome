import { once } from "node:events";
import { connectObjects, socketChannel } from "@tome/kit/objects";
import { WebSocket } from "ws";
import type { TomeServerInstance } from "../../src/http/http-server.js";

export async function connectHostObjects(server: Pick<TomeServerInstance, "token" | "url">) {
	const socket = new WebSocket(`${server.url.replace("http://", "ws://")}/ws/objects`, [`tome-token.${server.token}`]);
	try {
		await once(socket, "open", { signal: AbortSignal.timeout(3000) });
		return connectObjects(socketChannel(socket));
	} catch (error) {
		socket.terminate();
		throw error;
	}
}
