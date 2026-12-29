import { once } from "node:events";
import type { Server, ServerResponse } from "node:http";
import { isTimerInterval } from "../platform.ts";

/** Bind to loopback on an assigned port unless the application chooses a different address. */
export async function listenHttp(server: Server, host = "127.0.0.1", port = 0) {
	await once(server.listen(port, host), "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("HTTP listener unavailable.");
	return address.port;
}

export function canSendError(res: ServerResponse) {
	if (res.destroyed) return false;
	if (!res.headersSent) return true;
	if (!res.writableEnded) res.destroy();
	return false;
}

export interface ShutdownOptions {
	graceMs?: number;
	sockets?: Iterable<{ destroy(): void }>;
	upgrades?: {
		close(done: () => void): void;
		clients: Iterable<{ terminate(): void }>;
	};
}

/** Stop accepting requests, drain active responses and force remaining connections closed after the grace period. */
export async function closeHttp(
	servers: Iterable<Server>,
	{ graceMs = 1500, sockets = [], upgrades }: ShutdownOptions = {},
) {
	if (!isTimerInterval(graceMs)) throw new RangeError("Invalid shutdown interval.");
	const listening = [...new Set(servers)].filter((server) => server.listening);
	const drained = listening.map((listener) => new Promise<void>((done) => listener.close(() => done())));
	if (upgrades) drained.push(new Promise<void>((done) => upgrades.close(done)));
	const timer = setTimeout(() => {
		for (const server of listening) server.closeAllConnections();
		for (const socket of sockets) socket.destroy();
		if (upgrades) for (const client of upgrades.clients) client.terminate();
	}, graceMs).unref();
	try {
		await Promise.all(drained);
	} finally {
		clearTimeout(timer);
	}
}
