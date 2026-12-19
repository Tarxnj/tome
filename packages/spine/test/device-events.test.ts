import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { expect, it, vi } from "vitest";
import { type DeviceConnection, EventHub } from "@tome/spine/sync";

it("sends one typed event to a connected device and stops sending to a closed socket", async () => {
	const events = new EventHub<{ type: string }>();
	const received: string[] = [];
	const remove = events.observe((event) => received.push(event.type));
	const peers = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	const listening = once(peers, "listening");
	peers.on("connection", (peer) => events.add(peer));
	await listening;
	const address = peers.address();
	if (!address || typeof address === "string") throw new Error("expected a loopback port");
	const client = new WebSocket(`ws://127.0.0.1:${address.port}`);
	try {
		await once(client, "open");
		const message = once(client, "message");
		events.emit({ type: "saved" });
		expect(JSON.parse(String((await message)[0]))).toEqual({ type: "saved" });
		remove();
		const closed = once(client, "close");
		events.close();
		await closed;
		events.emit({ type: "ignored" });
		expect(received).toEqual(["saved"]);
		expect(() => events.observe(() => {})).toThrow(/closed/);
		expect(() => events.add(client)).toThrow(/closed/);
	} finally {
		events.close();
		client.terminate();
		peers.close();
	}
});

it("isolates a broken listener and cleans up disconnected devices", () => {
	vi.useFakeTimers();
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const hub = new EventHub<string>();
	const broken = () => {
		throw new Error("disconnected");
	};
	const terminate = vi.fn();
	let disconnect = () => {};
	try {
		hub.observe(broken);
		const connection: DeviceConnection = {
			readyState: 1,
			OPEN: 1,
			bufferedAmount: 0,
			ping: broken,
			terminate,
			close: broken,
			send: broken,
			on(_event, listener) {
				disconnect = listener;
			},
		};
		hub.add({ ...connection, readyState: 3, close() {}, on() {} });
		hub.add(connection);
		vi.advanceTimersByTime(25_000);
		hub.emit("update");
		expect(terminate).toHaveBeenCalledTimes(2);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("disconnected"));
		disconnect();
		hub.emit("again");
		expect(terminate).toHaveBeenCalledTimes(2);
		hub.add(connection);
		hub.close();
		expect(terminate).toHaveBeenCalledTimes(3);
	} finally {
		hub.close();
		vi.useRealTimers();
		warn.mockRestore();
	}
});
