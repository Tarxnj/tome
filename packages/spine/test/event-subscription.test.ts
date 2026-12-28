import { EventEmitter, once } from "node:events";
import { createEventSubscription, connectSocket } from "@tome/spine/client";
import { EventHub, type DeviceConnection } from "@tome/spine/sync";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";

const changed = Type.Object({ count: Type.Number() });

it("recovers a snapshot on a sequence gap and ignores duplicates, malformed frames and stale arrivals", () => {
	const apply = vi.fn();
	const refresh = vi.fn();
	const handlers = createEventSubscription(changed, { apply, refresh, disconnected() {} });
	const deliver = (sequence: number, count: unknown) =>
		handlers.message(new MessageEvent("message", { data: JSON.stringify({ sequence, event: { count } }) }));
	deliver(1, 3);
	deliver(1, 3);
	deliver(2, "bad");
	deliver(3, 7);
	deliver(2, 4);
	deliver(4, 8);
	expect(apply.mock.calls).toEqual([[{ count: 3 }], [{ count: 8 }]]);
	expect(refresh.mock.calls).toEqual([["gap"]]);
});

it("receives the current value after losing the socket without resending a command", async () => {
	const hub = new EventHub<{ count: number }>();
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing port");
	server.on("connection", (socket) => hub.add(socket, { sequenced: true }));
	let current = 0;
	const seen: number[] = [];
	const close = connectSocket(
		() => new WebSocket(`ws://127.0.0.1:${address.port}`),
		createEventSubscription(changed, {
			apply: (event) => seen.push(event.count),
			refresh: () => seen.push(current),
			disconnected() {
				current = 2;
				hub.emit({ count: current });
			},
		}),
	);
	try {
		await expect.poll(() => seen).toEqual([0]);
		hub.emit({ count: ++current });
		await expect.poll(() => seen).toEqual([0, 1]);
		for (const peer of server.clients) peer.terminate();
		await expect.poll(() => seen, { timeout: 4000 }).toEqual([0, 1, 2]);
		hub.emit({ count: ++current });
		await expect.poll(() => seen).toEqual([0, 1, 2, 3]);
	} finally {
		close();
		hub.close();
		server.close();
	}
});

it("closes an overloaded socket instead of leaving a subscriber silently stale", () => {
	const hub = new EventHub<string>();
	const socket: DeviceConnection = {
		readyState: 1,
		OPEN: 1,
		bufferedAmount: 4 * 1024 * 1024,
		send: vi.fn(),
		terminate: vi.fn(),
		close() {},
		ping() {},
		on() {},
	};
	try {
		hub.add(socket, { sequenced: true });
		hub.emit("last");
		expect(socket.send).not.toHaveBeenCalled();
		expect(socket.terminate).toHaveBeenCalledOnce();
	} finally {
		hub.close();
	}
});

it.each(["events", "monitor"])(
	"keeps a quiet %s connection alive when its adapter has no pong subscription",
	async (mode) => {
		vi.useFakeTimers();
		const hub = new EventHub<string>();
		const closed = vi.fn();
		const socket = { readyState: 1, close: closed } as unknown as WebSocket;
		const events = new EventEmitter();
		const ping = vi.fn();
		const send = vi.fn((data: string) => socket.onmessage?.(new MessageEvent("message", { data })));
		const peer: DeviceConnection = {
			readyState: 1,
			OPEN: 1,
			bufferedAmount: 0,
			on: (event, listener) => events.on(event, listener),
			ping,
			send,
			close() {},
			terminate: vi.fn(),
		};
		const opened = vi.fn(() => {
			if (mode === "events") hub.add(peer, { heartbeat: true });
			else hub.monitor(peer, { heartbeat: true });
		});
		const disconnected = vi.fn();
		const message = vi.fn();
		const open = vi.fn(() => socket);
		const stop = connectSocket(open, { opened, disconnected, message }, { heartbeat: true });
		try {
			await vi.advanceTimersByTimeAsync(125_000);
			expect(open).toHaveBeenCalledOnce();
			expect(opened).toHaveBeenCalledOnce();
			expect(disconnected).not.toHaveBeenCalled();
			expect(closed).not.toHaveBeenCalled();
			expect(message).not.toHaveBeenCalled();
			expect(ping).toHaveBeenCalledTimes(5);
			expect(send.mock.calls).toEqual(Array.from({ length: 6 }, () => ['{"heartbeat":1}']));
			events.emit("close");
			await vi.advanceTimersByTimeAsync(25_000);
			expect(ping).toHaveBeenCalledTimes(5);
			expect(send).toHaveBeenCalledTimes(6);
		} finally {
			stop();
			hub.close();
			vi.useRealTimers();
		}
	},
);

it.each(["close", "error"] as const)(
	"stops heartbeat delivery when a no-pong adapter emits %s while pinging",
	(event) => {
		vi.useFakeTimers();
		const hub = new EventHub<string>();
		const events = new EventEmitter();
		const send = vi.fn();
		const ping = vi.fn(() => events.emit(event));
		try {
			hub.monitor(
				{
					readyState: 1,
					OPEN: 1,
					bufferedAmount: 0,
					on: (event, listener) => events.on(event, listener),
					ping,
					send,
					close() {},
					terminate() {},
				},
				{ heartbeat: true },
			);
			vi.advanceTimersByTime(75_000);
			expect(ping).toHaveBeenCalledOnce();
			expect(send).toHaveBeenCalledExactlyOnceWith('{"heartbeat":1}');
		} finally {
			hub.close();
			vi.useRealTimers();
		}
	},
);

it("ignores invalid sequence numbers and network frames without poisoning the next sequence", () => {
	const apply = vi.fn();
	const refresh = vi.fn();
	const handlers = createEventSubscription(changed, { apply, refresh, disconnected() {} });
	const send = (data: unknown) => handlers.message(new MessageEvent("message", { data }));
	for (const data of ["{", "null", true, "0", "[]"]) send(data);
	for (const sequence of ["1", 0, 1.5, Number.MAX_SAFE_INTEGER + 1, 1]) {
		send(JSON.stringify({ sequence, event: { count: 1 } }));
	}
	expect(apply).toHaveBeenCalledExactlyOnceWith({ count: 1 });
	expect(refresh).not.toHaveBeenCalled();
});

it("closes an asynchronously opened socket if its view has already unmounted", async () => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing port");
	const socket = new WebSocket(`ws://127.0.0.1:${address.port}`);
	const opened = vi.fn();
	const disconnected = vi.fn();
	const pending = Promise.withResolvers<WebSocket>();
	const close = connectSocket(() => pending.promise, { opened, disconnected, message: vi.fn() });
	try {
		close();
		await once(socket, "open");
		const ended = once(socket, "close");
		pending.resolve(socket);
		await ended;
		expect(opened).not.toHaveBeenCalled();
		expect(disconnected).not.toHaveBeenCalled();
	} finally {
		socket.close();
		server.close();
	}
});

it("ignores missing or non-finite event payloads without consuming their sequence", () => {
	const apply = vi.fn();
	const refresh = vi.fn();
	const handlers = createEventSubscription(Type.Unknown(), { apply, refresh, disconnected() {} });
	for (const data of ['{"sequence":1}', '{"sequence":1,"event":1e500}', '{"sequence":1,"event":"ready"}'])
		handlers.message(new MessageEvent("message", { data }));
	expect(apply).toHaveBeenCalledExactlyOnceWith("ready");
	expect(refresh).not.toHaveBeenCalled();
});
