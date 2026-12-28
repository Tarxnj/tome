import { EventEmitter, once } from "node:events";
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
		expect(terminate).toHaveBeenCalledOnce();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("disconnected"));
		disconnect();
		hub.emit("again");
		expect(terminate).toHaveBeenCalledOnce();
		hub.add(connection);
		hub.emit("retry");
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

it("reports rejected observers and starts new listeners on the next event", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const hub = new EventHub<string>();
	const seen: string[] = [];
	const rejected = Promise.reject(new Error("offline"));
	void rejected.catch(() => {});
	const late = (value: string) => seen.push(value);
	try {
		hub.observe(() => {
			hub.observe(late);
			return rejected;
		});
		hub.emit("one");
		await Promise.resolve();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("offline"));
		hub.emit("two");
		expect(seen).toEqual(["two"]);
	} finally {
		await Promise.resolve();
		hub.close();
		warning.mockRestore();
	}
});

it("delivers nested host events to observers and devices in the same order", () => {
	const hub = new EventHub<number>();
	const remote: number[] = [];
	const observed: number[] = [];
	try {
		hub.add({
			readyState: 1,
			OPEN: 1,
			bufferedAmount: 0,
			on() {},
			ping() {},
			close() {},
			terminate() {},
			send(payload) {
				remote.push(Number(payload));
			},
		});
		hub.observe((value) => {
			if (value === 1) hub.emit(2);
		});
		hub.observe((value) => observed.push(value));
		hub.emit(1);
		expect.soft(remote).toEqual([1, 2]);
		expect(observed).toEqual([1, 2]);
	} finally {
		hub.close();
	}
});

it("does not deliver an in-flight event to a replacement registration", () => {
	const events = new EventHub<number>();
	try {
		const received: number[] = [];
		const receive = (value: number) => {
			received.push(value);
		};
		events.observe((value) => {
			if (value !== 1) return;
			original();
			events.observe(receive);
			original();
		});
		const original = events.observe(receive);
		events.emit(1);
		events.emit(2);
		expect(received).toEqual([2]);
	} finally {
		events.close();
	}
});

it("retires a silent peer on the next heartbeat and keeps responsive peers subscribed", () => {
	vi.useFakeTimers();
	const hub = new EventHub<string>();
	function peer() {
		return Object.assign(new EventEmitter(), {
			readyState: 1,
			OPEN: 1,
			bufferedAmount: 0,
			send: vi.fn(),
			ping: vi.fn(),
			terminate: vi.fn(),
			close: vi.fn(),
		});
	}
	const silent = peer();
	const live = peer();
	try {
		hub.add(silent);
		hub.add(live, { sequenced: true });
		vi.advanceTimersByTime(25_000);
		expect(silent.terminate).not.toHaveBeenCalled();
		expect(silent.ping).toHaveBeenCalledOnce();
		for (let i = 0; i < 3; i++) {
			live.emit("pong");
			vi.advanceTimersByTime(25_000);
		}
		hub.emit("saved");
		expect(silent.terminate).toHaveBeenCalledOnce();
		expect(silent.ping).toHaveBeenCalledOnce();
		expect(silent.send).not.toHaveBeenCalled();
		expect(live.ping).toHaveBeenCalledTimes(4);
		expect(live.terminate).not.toHaveBeenCalled();
		expect(live.send).toHaveBeenCalledExactlyOnceWith('{"sequence":1,"event":"saved"}');
	} finally {
		hub.close();
		vi.useRealTimers();
	}
});

it("isolates a failed connection shutdown and reports observer failures in a browser", () => {
	const hub = new EventHub<string>();
	const broken = () => {
		throw new Error("offline");
	};
	const closed = vi.fn();
	const sent = vi.fn();
	const peer: DeviceConnection = {
		readyState: 1,
		OPEN: 1,
		bufferedAmount: 0,
		on() {},
		ping() {},
		send: sent,
		close: closed,
		terminate: broken,
	};
	const failed = vi.fn(broken);
	using log = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		hub.add({ ...peer, send: failed, close: broken });
		hub.add(peer);
		hub.observe(broken);
		vi.stubGlobal("process", undefined);
		hub.emit("one");
		hub.emit("two");
		hub.close();
	} finally {
		vi.unstubAllGlobals();
		hub.close();
	}
	expect(log).toHaveBeenCalledWith(expect.stringContaining("Event listener failed: offline"));
	expect(failed).toHaveBeenCalledOnce();
	expect(sent.mock.calls).toEqual([['"one"'], ['"two"']]);
	expect(closed).toHaveBeenCalledOnce();
});

it("detects abandoned object sockets without giving them access to event data", () => {
	vi.useFakeTimers();
	const hub = new EventHub<{ personal: string }>();
	const peer = () =>
		Object.assign(new EventEmitter(), {
			readyState: 1,
			OPEN: 1,
			bufferedAmount: 0,
			send: vi.fn(),
			ping: vi.fn(),
			terminate: vi.fn(),
			close: vi.fn(),
		});
	const one = peer(),
		two = peer(),
		broken = peer();
	try {
		hub.monitor(one, { heartbeat: true });
		hub.monitor(one, { heartbeat: true });
		expect(one.listenerCount("close")).toBe(1);
		hub.monitor(two);
		broken.send.mockImplementation(() => {
			throw Error("unavailable");
		});
		hub.monitor(broken, { heartbeat: true });
		expect(broken.terminate).toHaveBeenCalledOnce();
		hub.emit({ personal: "private" });
		expect(one.send.mock.calls).toEqual([['{"heartbeat":1}']]);
		expect(two.send).not.toHaveBeenCalled();
		vi.advanceTimersByTime(25_000);
		one.emit("pong");
		expect(one.send).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(25_000);
		expect(two.terminate).toHaveBeenCalledOnce();
		expect(one.terminate).not.toHaveBeenCalled();
		one.emit("close");
		one.emit("pong");
		expect(one.send).toHaveBeenCalledTimes(2);
	} finally {
		hub.close();
		vi.useRealTimers();
	}
});
