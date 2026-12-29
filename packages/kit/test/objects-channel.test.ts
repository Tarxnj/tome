import { fork } from "node:child_process";
import { once } from "node:events";
import { Type } from "typebox";
import { it, expect, onTestFinished, vi } from "vitest";
import {
	connectObjects,
	objectInbox,
	socketChannel,
	defineObject,
	ObjectHost,
	openObject,
	provideObject,
	serveObjects,
	type ObjectChannel,
} from "@tome/kit/objects";

const meter = defineObject({
	name: "meter",
	version: 1,
	key: Type.String(),
	view: Type.Integer(),
	methods: {
		set: { input: Type.Integer(), result: Type.Null() },
	},
});

it("holds a live object in a different process, receives changes and drops its state on disconnect", async () => {
	const child = fork(new URL("./fixtures/object-host.mjs", import.meta.url), [], { execArgv: [] });
	const gone = once(child, "exit");
	const ended = new AbortController();
	child.on("disconnect", () => ended.abort());
	onTestFinished(async () => {
		if (child.connected) child.disconnect();
		await gone;
	});
	const link = connectObjects({
		signal: ended.signal,
		send: (frame) => child.send(frame),
		subscribe(listener) {
			child.on("message", listener);
			return () => child.off("message", listener);
		},
	});
	const value = await openObject(link, meter, "item");
	const second = await openObject(link, meter, "item");
	expect(value.getSnapshot()).toEqual({ status: "ready", value: 0 });
	await value.call("set", 9);
	await expect.poll(() => second.getSnapshot()).toEqual({ status: "ready", value: 9 });
	child.send("tick");
	await expect.poll(() => value.getSnapshot()).toEqual({ status: "ready", value: 10 });
	await expect(second.call("set", -1)).rejects.toThrow("Object unavailable");
	const stalled = value.call("set", 100);
	const failure = expect(stalled).rejects.toThrow();
	await gone;
	await failure;
	expect(link.signal.aborted).toBe(true);
	expect(value.getSnapshot().status).toBe("unavailable");
	expect(second.getSnapshot().status).toBe("unavailable");
	expect(child.listenerCount("message")).toBe(0);
});

function pipe() {
	const closed = new AbortController();
	const ends = new Map<number, (frame: unknown) => void>();
	const port = (id: number): ObjectChannel => ({
		signal: closed.signal,
		send: (frame) => ends.get(1 - id)?.(structuredClone(frame)),
		subscribe(listener) {
			ends.set(id, listener);
			return () => ends.delete(id);
		},
	});
	return { a: port(0), b: port(1), ends, closed };
}

it("closes both peers on revocation or a malformed envelope and detaches listeners", async () => {
	for (const mode of ["revoke", "close", "bad request", "bad reply", "disconnect"]) {
		const { a, b, ends, closed } = pipe();
		const release = vi.fn();
		const host = new ObjectHost([
			provideObject(meter, {
				allow: () => true,
				open: () => ({ read: () => 1, methods: { set: () => null }, close: release }),
			}),
		]);
		const server = host.connect("user");
		serveObjects(server, a);
		const client = connectObjects(b);
		const ref = await openObject(client, meter, "test");
		if (mode === "revoke") host.revoke(() => true);
		if (mode === "close") client.close();
		if (mode === "disconnect") closed.abort();
		if (mode === "bad request") b.send({ kind: "call", seq: "1", request: {} });
		if (mode === "bad reply") a.send({ kind: "result", seq: 1, error: 42 });
		expect(server.signal.aborted).toBe(true);
		expect(ends.size).toBe(0);
		expect(ref.getSnapshot().status).toBe("unavailable");
		await host.close();
		expect(release).toHaveBeenCalledOnce();
	}
});

it("closes a malformed frame during listener registration and ignores late calls", () => {
	const detached = vi.fn();
	const send = vi.fn();
	const transport = connectObjects({
		signal: new AbortController().signal,
		send,
		subscribe(receive) {
			receive(null);
			receive({ kind: "closed" });
			return detached;
		},
	});
	expect(transport.signal.aborted).toBe(true);
	expect(detached).toHaveBeenCalledOnce();
	transport.close();
	transport.subscribe(() => {
		throw Error("unexpected notice");
	})();
	expect(send).toHaveBeenCalledTimes(1);
});
it("detaches mid-setup when a socket closes just before its first listener", () => {
	const close = vi.fn();
	let open = true;
	const socket = {
		get readyState() {
			return open ? 1 : 3;
		},
		bufferedAmount: 0,
		send: vi.fn(),
		close,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	};
	const channel = socketChannel(socket);
	open = false;
	const client = connectObjects(channel);
	expect(client.signal.aborted).toBe(true);
	expect(close).toHaveBeenCalledOnce();
	expect(socket.removeEventListener).toHaveBeenCalledTimes(3);
});
it.each(["call", "view"])(
	"cancels an in-flight %s grant through the channel and leaves other requests intact",
	async (mode) => {
		const seen = Promise.withResolvers<AbortSignal>();
		const { a, b } = pipe();
		const host = new ObjectHost([
			provideObject(meter, {
				allow: ({ key, signal }) => {
					if (key === "ok") return true;
					seen.resolve(signal);
					return new Promise<boolean>((resolve) => signal.addEventListener("abort", () => resolve(false)));
				},
				open: () => ({ read: () => 1, methods: { set: () => null } }),
			}),
		]);
		serveObjects(host.connect(null), a);
		const client = connectObjects(b);
		const controller = new AbortController();
		try {
			const pending =
				mode === "call"
					? client.call({ op: "open", type: meter.name, key: "slow", version: 1 }, controller.signal)
					: openObject(client, meter, "slow", { signal: controller.signal });
			const signal = await seen.promise;
			controller.abort(Error("reader closed"));
			await expect(pending).rejects.toThrow("reader closed");
			expect(signal.aborted).toBe(true);
			const next = await openObject(client, meter, "ok");
			expect(next.getSnapshot()).toMatchObject({ value: 1 });
			await next.release();
		} finally {
			client.close();
			await host.close();
		}
	},
);
it("ignores stale disconnects from an earlier inbox listener", () => {
	const box = objectInbox(() => {});
	const old = box.subscribe(() => {});
	old();
	const second = vi.fn();
	const detach = box.subscribe(second);
	old();
	box.receive({ id: 5 });
	expect(second).toHaveBeenCalledWith({ id: 5 });
	detach();
	box.close();
});

it.each(["throw", "close"])("releases the authenticated link on %s during notice setup", async (failure) => {
	const host = new ObjectHost([]);
	const link = host.connect("viewer");
	const { a, ends } = pipe();
	const detach = vi.fn();
	try {
		const start = () =>
			serveObjects(
				{
					...link,
					subscribe() {
						if (failure === "throw") throw Error("cannot subscribe");
						link.close();
						return detach;
					},
				},
				a,
			);
		if (failure === "throw") expect(start).toThrow("cannot subscribe");
		else {
			start();
			expect(detach).toHaveBeenCalledOnce();
		}
		expect(link.signal.aborted).toBe(true);
		expect(ends.size).toBe(0);
	} finally {
		await host.close();
	}
});

it("rejects incomplete binary method envelopes without invoking the provider", async () => {
	const { a, b } = pipe();
	const run = vi.fn(() => null);
	const host = new ObjectHost([
		provideObject(meter, { allow: () => true, open: () => ({ read: () => 0, methods: { set: run } }) }),
	]);
	const link = host.connect(null);
	serveObjects(link, a);
	const client = connectObjects(b);
	try {
		const key = await client.call({ op: "open", type: meter.name, version: 1, key: "example" });
		if (typeof key !== "string") throw Error("No handle");
		const invoke = { op: "invoke", key, method: "set" } as const;
		// @ts-expect-error The method input is required on the wire.
		await expect(client.call(invoke)).rejects.toThrow();
		await expect(
			client.call({
				...invoke,
				input: 1,
				// @ts-expect-error Unrecognized request properties are rejected.
				extra: true,
			}),
		).rejects.toThrow();
		expect(run).not.toHaveBeenCalled();
		await expect(client.call({ ...invoke, input: 1 })).resolves.toBeNull();
		expect(run).toHaveBeenCalledOnce();
	} finally {
		client.close();
		await host.close();
	}
});

function singleHandleHost() {
	return new ObjectHost(
		[
			provideObject(meter, {
				allow: () => true,
				open: () => ({ read: () => 1, methods: { set: () => null } }),
			}),
		],
		{ limit: 1 },
	);
}

it("returns a cancelled admission in transit before another request needs the last handle", async () => {
	const host = singleHandleHost();
	const { a, b } = pipe();
	const first = Promise.withResolvers<object>();
	let delay = true;
	serveObjects(host.connect(null), {
		...a,
		send(frame) {
			if (delay) first.resolve(frame);
			else a.send(frame);
		},
	});
	const client = connectObjects(b);
	const cancel = new AbortController();
	try {
		const opening = openObject(client, meter, "first", { signal: cancel.signal });
		const delayed = await first.promise;
		cancel.abort(Error("switched"));
		await expect(opening).rejects.toThrow("switched");
		delay = false;
		expect(host.presence(meter, "first", () => true).getSnapshot()).toEqual([]);
		a.send(delayed);
		const active = await openObject(client, meter, "next");
		expect(active.getSnapshot()).toMatchObject({ value: 1 });
		await active.release();
	} finally {
		client.close();
		await host.close();
	}
});

it("returns a grant that settles after cancellation even if the provider ignores the signal", async () => {
	const host = singleHandleHost();
	const link = host.connect(null);
	const { a, b } = pipe();
	const acquired = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const released = Promise.withResolvers<void>();
	serveObjects(
		{
			...link,
			async call(request) {
				const value = await link.call(request);
				if (request.op === "open" && request.key === "first") {
					acquired.resolve();
					await finish.promise;
				}
				if (request.op === "release") released.resolve();
				return value;
			},
		},
		a,
	);
	const client = connectObjects(b);
	const stop = new AbortController();
	try {
		const opening = openObject(client, meter, "first", { signal: stop.signal });
		await acquired.promise;
		stop.abort(Error("left"));
		await expect(opening).rejects.toThrow("left");
		finish.resolve();
		await released.promise;
		const next = await openObject(client, meter, "next");
		expect(next.getSnapshot()).toMatchObject({ value: 1 });
		await next.release();
	} finally {
		finish.resolve();
		client.close();
		await host.close();
	}
});
