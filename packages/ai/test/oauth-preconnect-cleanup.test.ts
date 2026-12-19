import { connect } from "node:net";
import { once } from "node:events";
import { expect, test } from "vitest";
import { startOAuthCallbackServer } from "../src/auth/oauth/callback-server.ts";

test("closing a callback listener closes a browser preconnect that has sent no request", async () => {
	const server = await startOAuthCallbackServer({
		providerName: "Local test",
		host: "127.0.0.1",
		port: 0,
		path: "/callback",
		complete: async (code) => code,
	});
	const socket = connect(Number(new URL(server.redirectUri).port), "127.0.0.1");
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await once(socket, "connect");
		await new Promise<void>((resolve) => setImmediate(resolve));
		const closed = new Promise<boolean>((resolve) => {
			socket.on("error", () => {});
			socket.once("close", () => resolve(true));
		});
		server.close();
		expect(
			await Promise.race([
				closed,
				new Promise<boolean>((resolve) => {
					timer = setTimeout(() => resolve(false), 200);
				}),
			]),
		).toBe(true);
	} finally {
		clearTimeout(timer);
		socket.destroy();
		server.close();
	}
});
