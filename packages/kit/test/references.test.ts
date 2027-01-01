import { fork } from "node:child_process";
import { once } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Type } from "typebox";
import { it, expect, vi, onTestFinished } from "vitest";
import { createCallClient, type CallReply } from "../src/transport/calls.ts";
import { createReferenceHost, connectReference, type ReferenceRequest } from "../src/transport/references.ts";

const contract = { view: Type.Number(), change: Type.Integer(), result: Type.Integer() };
it("keeps order changes compatible with readers that only understand basic edits", async () => {
	const contract = {
		view: Type.Array(Type.Object({ id: Type.Number(), label: Type.String() })),
		change: Type.Number(),
		result: Type.Number(),
	};
	let rows = [1, 2, 3].map((id) => ({ id, label: `word ${id}`.repeat(400) }));
	const host = createReferenceHost(contract);
	const key = host.publish(() => ({ read: async () => rows, change: async (n) => n }));
	try {
		const first = await host.call({ op: "read", key });
		if (!first || typeof first !== "object" || !("token" in first)) throw new Error("Expected a base revision");
		rows = rows.toReversed();
		const request = { op: "read", key, after: first.token };
		expect(JSON.stringify(await host.call(request))).not.toContain('"order"');
		const update = await host.call({ ...request, compactEdits: true });
		expect(update).toMatchObject({ kind: "delta", edits: [["order", [], 0, [2, 1, 0]]] });
	} finally {
		host.close();
	}
});

it("shares a live value over process IPC and releases the server reference and local subscription", async () => {
	const child = fork(new URL("./fixtures/reference-host.mjs", import.meta.url), [], { execArgv: [] });
	const closed = once(child, "exit");
	const client = createCallClient<ReferenceRequest>((request) => child.send(request));
	onTestFinished(async () => {
		client.close();
		if (child.connected) child.disconnect();
		await closed;
	});
	const [key] = await Promise.race([
		once(child, "message"),
		closed.then(() => {
			throw Error("child exited early");
		}),
	]);
	if (typeof key !== "string") throw Error("child did not issue a reference");
	let invalidate: (() => void) | undefined;
	child.on("message", (reply: CallReply | "changed") => {
		if (reply === "changed") invalidate?.();
		else client.receive(reply);
	});
	const reference = connectReference(contract, key, client, {
		subscribe(refresh) {
			invalidate = refresh;
			return () => {
				invalidate = undefined;
			};
		},
	});
	const settled = Promise.withResolvers<void>();
	const stop = reference.subscribe(() => settled.resolve());
	await settled.promise;
	expect(reference.getSnapshot()).toEqual({ status: "ready", value: 2 });
	expect(await reference.change(3)).toBe(5);
	expect(reference.getSnapshot()).toEqual({ status: "ready", value: 5 });
	const changed = Promise.withResolvers<void>();
	const observe = reference.subscribe(() => changed.resolve());
	child.send("increment");
	await changed.promise;
	expect(reference.getSnapshot()).toEqual({ status: "ready", value: 6 });
	observe();
	await reference.release();
	stop();
	await reference.release();
	expect(invalidate).toBeUndefined();
	expect(reference.getSnapshot().status).toBe("unavailable");
	await expect(reference.change(2)).rejects.toThrow(/unavailable/);
	await expect(client.call({ op: "read", key })).rejects.toThrow(/unavailable/);
});
it("ignores malformed requests and a client disconnected before subscribing", async () => {
	const host = createReferenceHost(contract);
	const read = vi.fn(async () => 3);
	const change = vi.fn(async (value: number) => value);
	const key = host.publish(() => ({ read, change }));
	try {
		for (const request of [
			null,
			{},
			{ key, op: "read", after: "x".repeat(257) },
			{ key, op: "change" },
			{ key, op: "other" },
		])
			await expect(host.call(request)).rejects.toThrow(/unavailable/);
		const call = vi.fn(host.call);
		const offline = connectReference(contract, key, { call }, { signal: AbortSignal.abort() });
		const unsubscribe = offline.subscribe(() => {
			throw new Error("Late update");
		});
		await expect(offline.change(4)).rejects.toThrow(/unavailable/);
		unsubscribe();
		await offline.release();
		expect(call).not.toHaveBeenCalled();
		expect(read).not.toHaveBeenCalled();
		expect(change).not.toHaveBeenCalled();
		const connected = connectReference(contract, key, { call });
		expect(await connected.change(5)).toBe(5);
		await connected.release();
		host.revoke(key);
		await expect(host.call({ key, op: "read" })).rejects.toThrow(/unavailable/);
	} finally {
		host.close();
	}
});

it("limits authority to one peer and live grant, even after a pending read or lease expires", async () => {
	vi.useFakeTimers();
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const host = createReferenceHost(contract, { limit: 1, lifetimeMs: 3000 });
	const outsider = createReferenceHost(contract);
	const change = vi.fn(async (input: number) => input);
	const read = Promise.withResolvers<number>();
	let allowed = true;
	const key = host.publish(() => (allowed ? { read: () => read.promise, change } : undefined));
	expect(() => host.publish(() => undefined)).toThrow(/limit/);
	await expect(outsider.call({ op: "change", key, input: 1 })).rejects.toThrow(/unavailable/);
	await expect(host.call({ op: "change", key, input: 1.5 })).rejects.toThrow();
	expect(change).not.toHaveBeenCalled();
	await expect(host.call({ op: "change", key, input: 1 })).resolves.toBe(1);
	allowed = false;
	await expect(host.call({ op: "change", key, input: 2 })).rejects.toThrow(/unavailable/);
	expect(change).toHaveBeenCalledTimes(1);
	allowed = true;
	const late = host.call({ op: "read", key });
	host.revoke(key);
	read.resolve(456);
	await expect(late).rejects.toThrow(/unavailable/);
	const other = host.publish(() => ({ read: async () => 4, change }));
	vi.advanceTimersByTime(3000);
	await expect(host.call({ op: "read", key: other })).rejects.toThrow(/unavailable/);
	const last = host.publish(() => ({ read: async () => 6, change }));
	host.close();
	outsider.close();
	expect(() => host.publish(() => undefined)).toThrow();
	await expect(host.call({ op: "read", key: last })).rejects.toThrow();
	expect(vi.getTimerCount()).toBe(0);
});
it("removes revoked values, stops delivery on disconnect and never repeats writes", async () => {
	const host = createReferenceHost(contract);
	const controller = new AbortController();
	const change = vi.fn(async () => {
		throw Error("save failed");
	});
	let allow = true;
	const key = host.publish(() => (allow ? { read: async () => 5, change } : undefined));
	const view = connectReference(contract, key, host, { signal: controller.signal });
	const stop = view.subscribe(() => {});
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: 5 });
	await expect(view.change(4)).rejects.toThrow("save failed");
	expect(change).toHaveBeenCalledTimes(1);
	allow = false;
	await view.refresh();
	expect(view.getSnapshot().status).toBe("unavailable");
	controller.abort();
	stop();
	await expect(view.change(5)).rejects.toThrow();
	host.close();
});

it.each(["read", "change"] as const)("withholds a late %s result after the user's grant is removed", async (op) => {
	const host = createReferenceHost(contract);
	const pending = Promise.withResolvers<number>();
	let permitted = true;
	const key = host.publish(() =>
		permitted ? { read: () => pending.promise, change: () => pending.promise } : undefined,
	);
	try {
		const late = host.call({ op, key, input: 2 });
		permitted = false;
		pending.resolve(9);
		await expect(late).rejects.toThrow("Reference unavailable");
	} finally {
		host.close();
	}
});

it("drops pending changes from a disconnected client without retry or late notification", async () => {
	const host = createReferenceHost(contract);
	const pending = Promise.withResolvers<number>();
	const change = vi.fn(() => pending.promise);
	const key = host.publish(() => ({ read: async () => 2, change }));
	const abort = new AbortController();
	const view = connectReference(contract, key, host, { signal: abort.signal });
	const emit = vi.fn();
	const stop = view.subscribe(emit);
	try {
		await view.refresh();
		const late = view.change(4);
		abort.abort();
		const calls = emit.mock.calls.length;
		pending.resolve(3);
		await expect(late).rejects.toThrow();
		expect(change).toHaveBeenCalledTimes(1);
		expect(view.getSnapshot().status).toBe("unavailable");
		expect(emit).toHaveBeenCalledTimes(calls);
	} finally {
		stop();
		host.close();
	}
});

it.each(["release", "close", "cancel", "expiry"])(
	"settles a stalled reference read and change on %s",
	async (cause) => {
		vi.useFakeTimers();
		const host = createReferenceHost(contract, { lifetimeMs: 1000 });
		const signal = new AbortController();
		const pending = Promise.withResolvers<number>();
		const settled = vi.fn();
		const change = vi.fn(() => pending.promise);
		try {
			const key = host.publish(() => ({ read: () => pending.promise, change }));
			const calls = ["read", "change"].map((op) => host.call({ op, key, input: 5 }, signal.signal).catch(settled));
			if (cause === "release") host.revoke(key);
			if (cause === "close") host.close();
			if (cause === "cancel") signal.abort(new Error("cancel"));
			await vi.advanceTimersByTimeAsync(cause === "expiry" ? 1000 : 0);
			expect(settled).toHaveBeenCalledTimes(2);
			expect(settled).toHaveBeenCalledWith(
				expect.objectContaining({ message: cause === "cancel" ? "cancel" : "Reference unavailable." }),
			);
			pending.reject(new Error("late failure"));
			await Promise.all(calls);
			expect(change).toHaveBeenCalledTimes(1);
		} finally {
			pending.resolve(0);
			host.close();
			vi.useRealTimers();
		}
	},
);

it("does not expose a late resource error after its grant is withdrawn", async () => {
	const host = createReferenceHost(contract);
	const pending = Promise.withResolvers<number>();
	let allowed = true;
	const key = host.publish(() =>
		allowed ? { read: () => pending.promise, change: async (input: number) => input } : undefined,
	);
	try {
		const late = host.call({ op: "read", key });
		allowed = false;
		pending.reject(new Error("private document name"));
		await expect(late).rejects.toThrow("Reference unavailable.");
	} finally {
		host.close();
	}
});

it("lets a peer stop waiting for a change even if the transport never replies", async () => {
	const pending = Promise.withResolvers<number>();
	const call = vi.fn((request: ReferenceRequest) =>
		request.op === "release" ? Promise.resolve(null) : pending.promise,
	);
	const ref = connectReference(contract, "test", { call });
	const settled = vi.fn();
	try {
		const result = ref.change(1).catch(settled);
		await ref.release();
		await nextTurn();
		expect(settled).toHaveBeenCalledTimes(1);
		await result;
		expect(call).toHaveBeenCalledTimes(2);
	} finally {
		pending.resolve(1);
	}
});

it("expires references before a delayed cleanup timer can run and frees their capacity", async () => {
	expect(() => createReferenceHost(contract, { lifetimeMs: 0 })).toThrow(/limits/);
	vi.useFakeTimers();
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const host = createReferenceHost(contract, { limit: 1, lifetimeMs: 2000 });
	try {
		const read = vi.fn(async () => 1);
		const grant = () => ({ read, change: async (input: number) => input });
		const key = host.publish(grant);
		vi.setSystemTime(Date.now() + 2001);
		const next = host.publish(grant);
		expect(next).not.toBe(key);
		await expect(host.call({ op: "read", key })).rejects.toThrow(/unavailable/);
		vi.setSystemTime(Date.now() + 2000);
		await expect(host.call({ op: "read", key: next })).rejects.toThrow(/unavailable/);
		expect(host.publish(grant)).not.toBe(next);
		expect(read).not.toHaveBeenCalled();
	} finally {
		host.close();
	}
});

it("retries a failed subscription without keeping the rejected listener", async () => {
	const host = createReferenceHost(contract);
	const key = host.publish(() => ({ read: async () => 7, change: async (input) => input }));
	const detach = vi.fn();
	const offline = new Error("Event stream unavailable");
	let connected = false;
	const view = connectReference(contract, key, host, {
		subscribe() {
			if (!connected) throw offline;
			return detach;
		},
	});
	const rejected = vi.fn();
	const current = vi.fn();
	try {
		expect(() => view.subscribe(rejected)).toThrow(offline);
		connected = true;
		const stop = view.subscribe(current);
		await view.refresh();
		expect(view.getSnapshot()).toEqual({ status: "ready", value: 7 });
		expect(current).toHaveBeenCalledOnce();
		expect(rejected).not.toHaveBeenCalled();
		stop();
		expect(detach).toHaveBeenCalledOnce();
		expect(view.getSnapshot()).toEqual({ status: "loading" });
	} finally {
		await view.release();
		host.close();
	}
});

it("unsubscribes even when the channel closes during the initial subscription", async () => {
	const controller = new AbortController();
	const detach = vi.fn();
	const client = { call: vi.fn() };
	const view = connectReference(contract, "channel", client, {
		signal: controller.signal,
		subscribe() {
			controller.abort();
			return detach;
		},
	});
	const off = view.subscribe(() => {});
	try {
		expect(view.getSnapshot().status).toBe("unavailable");
		expect(detach).toHaveBeenCalledTimes(1);
		expect(client.call).not.toHaveBeenCalled();
	} finally {
		off();
	}
	expect(detach).toHaveBeenCalledTimes(1);
});

it("releases the remote resource even if local listener cleanup fails", async () => {
	const host = createReferenceHost(contract, { limit: 1 });
	const grant = () => ({ read: async () => 7, change: async (input: number) => input });
	const key = host.publish(grant);
	const onListenerError = vi.fn();
	const view = connectReference(contract, key, host, {
		onListenerError,
		subscribe: () => () => {
			throw Error("transport closed");
		},
	});
	const off = view.subscribe(() => {});
	try {
		await view.refresh();
		await view.release();
		expect(onListenerError).toHaveBeenCalledTimes(1);
		expect(host.publish(grant)).not.toBe(key);
	} finally {
		host.close();
		off();
	}
});

it("forwards a dedicated reference under a different key and checks the downstream grant per operation", async () => {
	const owner = createReferenceHost(contract);
	const peer = createReferenceHost(contract);
	const changed = vi.fn(async (input: number) => input);
	const upstream = owner.publish(() => ({ read: async () => 21, change: changed }));
	const lifetime = new AbortController();
	let editable = false;
	try {
		const key = peer.forward(owner, upstream, {
			signal: lifetime.signal,
			allow: (op) => op === "read" || editable,
		});
		expect(key).not.toBe(upstream);
		await expect(peer.call({ key: upstream, op: "read" })).rejects.toThrow(/unavailable/);
		const first = await peer.call({ key, op: "read" });
		expect(first).toMatchObject({ kind: "snapshot", value: 21 });
		if (typeof first !== "object" || first === null || !("token" in first)) throw Error("Expected a token");
		await expect(peer.call({ key, op: "read", after: first.token })).resolves.toMatchObject({
			kind: "delta",
			edits: [],
		});
		await expect(peer.call({ key, op: "change", input: 2 })).rejects.toThrow(/unavailable/);
		editable = true;
		await expect(peer.call({ key, op: "change", input: 2.5 })).rejects.toThrow();
		await expect(peer.call({ key, op: "change", input: 2 })).resolves.toBe(2);
		expect(changed).toHaveBeenCalledTimes(1);
		await peer.call({ key, op: "release" });
		await expect(owner.call({ key: upstream, op: "read" })).rejects.toThrow(/unavailable/);
	} finally {
		peer.close();
		owner.close();
	}
});

it("aborts work at the upstream hop and masks failures without leaking the route or replaying changes", async () => {
	const relay = createReferenceHost(contract, { limit: 1 });
	const lifetime = new AbortController();
	const signals: AbortSignal[] = [];
	const blocked = Promise.withResolvers<number>();
	const onReleaseError = vi.fn();
	let allowed = true;
	const call = vi.fn(async (message: ReferenceRequest, signal?: AbortSignal) => {
		if (message.op === "release") throw Error("release unavailable");
		if (!signal) throw Error("missing signal");
		signals.push(signal);
		if (message.op === "read")
			return calls++ === 0 ? { kind: "delta", edits: [] } : { kind: "snapshot", token: "private", value: 4 };
		if (message.input === 1) throw Error("secret upstream path");
		return blocked.promise;
	});
	let calls = 0;
	try {
		const key = relay.forward({ call }, "owner-only", {
			allow: () => allowed,
			signal: lifetime.signal,
			onReleaseError,
		});
		await expect(relay.call({ op: "read", key })).rejects.toThrow(/unavailable/);
		await expect(relay.call({ op: "change", key, input: 1 })).rejects.toThrow("Reference unavailable.");
		const pending = relay.call({ op: "read", key });
		allowed = false;
		await expect(pending).rejects.toThrow(/unavailable/);
		allowed = true;
		const cancel = new AbortController();
		const cancelled = relay.call({ op: "change", key, input: 2 }, cancel.signal);
		cancel.abort(Error("cancelled"));
		await expect(cancelled).rejects.toThrow(/cancelled/);
		expect(signals.at(-1)?.aborted).toBe(true);
		const changing = relay.call({ op: "change", key, input: 3 });
		lifetime.abort();
		await expect(changing).rejects.toThrow(/unavailable/);
		expect(signals.at(-1)?.aborted).toBe(true);
		expect(onReleaseError).toHaveBeenCalledOnce();
		expect(call).toHaveBeenCalledTimes(6);
		expect(() => relay.forward({ call }, "other", { allow: () => true, signal: lifetime.signal })).toThrow();
		expect(relay.publish(() => undefined)).toEqual(expect.any(String));
	} finally {
		blocked.resolve(1);
		relay.close();
	}
});

it("waits for the owner's release reply before the client can close its channel", async () => {
	const ack = Promise.withResolvers<null>();
	const released = vi.fn();
	const lifetime = new AbortController();
	const call = vi.fn(() => ack.promise);
	const relay = createReferenceHost(contract);
	try {
		const key = relay.forward({ call }, "upstream", { signal: lifetime.signal, allow: () => true });
		const ending = relay.call({ op: "release", key }).then(released);
		await expect(relay.call({ op: "read", key })).rejects.toThrow(/unavailable/);
		expect(released).not.toHaveBeenCalled();
		expect(call).toHaveBeenCalledOnce();
		ack.resolve(null);
		await ending;
		expect(released).toHaveBeenCalledWith(null);
	} finally {
		ack.resolve(null);
		relay.close();
	}
});

it("transmits a long shared text through a reference with small wire edits", async () => {
	const spec = { view: Type.String(), change: Type.String(), result: Type.String() };
	const host = createReferenceHost(spec);
	const initial = "research ".repeat(9000);
	let title = initial;
	const key = host.publish(() => ({ read: async () => title, change: async (text) => (title += text) }));
	const reads: number[] = [];
	const signal = new AbortController().signal;
	const live = connectReference(
		spec,
		key,
		{
			async call(request) {
				const frame = await host.call(request);
				if (request.op === "read") reads.push(JSON.stringify(frame).length);
				return frame;
			},
		},
		{ signal },
	);
	const stop = live.subscribe(() => {});
	try {
		await live.refresh();
		await live.change("summary");
		expect(live.getSnapshot()).toEqual({ status: "ready", value: `${initial}summary` });
		expect(reads[0]).toBeGreaterThan(80000);
		expect(reads.at(-1)).toBeLessThan(200);
	} finally {
		stop();
		await live.release();
		host.close();
	}
});

it("sends deltas between hosts without forwarding a guest's token or retaining a rejected base", async () => {
	const spec = { view: Type.String(), change: Type.String(), result: Type.String() };
	const owner = createReferenceHost(spec);
	const relay = createReferenceHost(spec);
	let body = "report ".repeat(8192);
	const key = owner.publish(() => ({ read: async () => body, change: async (text) => (body += text) }));
	const bases: (string | undefined)[] = [];
	const replies: unknown[] = [];
	let broken = false;
	const client = {
		async call(request: ReferenceRequest) {
			if (request.op === "read") {
				bases.push(request.after);
				if (broken) return { kind: "delta", token: "secret", base: "wrong", edits: [] };
			}
			const frame = await owner.call(request);
			replies.push(frame);
			return frame;
		},
	};
	try {
		const guest = relay.forward(client, key, { signal: new AbortController().signal, allow: () => true });
		const first = await relay.call({ op: "read", key: guest, after: "guess" });
		if (!first || typeof first !== "object" || !("token" in first)) throw Error("Expected first revision.");
		const token = first.token;
		body += "updated";
		const change = await relay.call({ op: "read", key: guest, after: token, textEdits: true });
		expect(JSON.stringify(change).length).toBeLessThan(200);
		expect(bases[0]).toBeUndefined();
		expect(bases[1]).toBeTypeOf("string");
		expect(bases[1]).not.toBe(token);
		expect(JSON.stringify(replies[1]).length).toBeLessThan(200);
		broken = true;
		await expect(relay.call({ op: "read", key: guest })).rejects.toThrow("Reference unavailable");
		broken = false;
		await expect(relay.call({ op: "read", key: guest })).resolves.toMatchObject({ kind: "snapshot", value: body });
		expect(bases.at(-1)).toBeUndefined();
	} finally {
		relay.close();
		owner.close();
	}
});

it("drops a completed change if the peer disconnects during the follow-up refresh", async () => {
	const refreshing = Promise.withResolvers<void>();
	const stalled = Promise.withResolvers<unknown>();
	const link = new AbortController();
	const ref = connectReference(
		contract,
		"note",
		{
			async call(request) {
				if (request.op === "change") return 4;
				if (request.op !== "read") return null;
				if (!request.after) return { kind: "snapshot", token: "one", value: 2 };
				refreshing.resolve();
				return stalled.promise;
			},
		},
		{ signal: link.signal },
	);
	const ready = Promise.withResolvers<void>();
	const stop = ref.subscribe(ready.resolve);
	try {
		await ready.promise;
		const pending = ref.change(2);
		await refreshing.promise;
		link.abort();
		await expect(pending).rejects.toThrow("Reference unavailable");
		expect(ref.getSnapshot()).toEqual({ status: "unavailable" });
	} finally {
		stop();
		stalled.resolve(null);
	}
});

it("keeps concurrent releases waiting for the same acknowledgement and stops on disconnect", async () => {
	const link = new AbortController();
	const ack = Promise.withResolvers<unknown>();
	const call = vi.fn(() => ack.promise);
	const ref = connectReference(contract, "note", { call }, { signal: link.signal });
	const first = ref.release();
	const second = ref.release();
	const released = vi.fn();
	const result = Promise.allSettled([first, second]);
	void second.then(released, released);
	try {
		await Promise.resolve();
		expect.soft(released).not.toHaveBeenCalled();
		link.abort(new Error("peer left"));
		const settled = await Promise.race([result, nextTurn()]);
		expect(settled).toMatchObject([{ status: "rejected" }, { status: "rejected" }]);
		expect(call).toHaveBeenCalledOnce();
	} finally {
		ack.resolve(null);
		await result;
	}
});

it("hides a reply when the last access check revokes its own reference", async () => {
	const host = createReferenceHost(contract);
	let checked = false;
	const key = host.publish(() => {
		if (checked) host.revoke(key);
		checked = true;
		return { read: async () => 7, change: async () => 8 };
	});
	try {
		await expect(host.call({ key, op: "read" })).rejects.toThrow("Reference unavailable");
	} finally {
		host.close();
	}
});

it("allows the downstream caller to stop waiting for a forwarded release", async () => {
	const host = createReferenceHost(contract);
	const ack = Promise.withResolvers<null>();
	const stop = new AbortController();
	const call = vi.fn(() => ack.promise);
	const key = host.forward({ call }, "owner", { signal: new AbortController().signal, allow: () => true });
	const release = host.call({ op: "release", key }, stop.signal);
	const error = new Error("disconnected");
	try {
		stop.abort(error);
		await expect(Promise.race([release, nextTurn()])).rejects.toBe(error);
		await expect(host.call({ key, op: "read" })).rejects.toThrow("Reference unavailable");
		expect(call).toHaveBeenCalledOnce();
	} finally {
		ack.resolve(null);
		host.close();
	}
});

it("releases a shared reference when its first request mounts another listener", async () => {
	const detach = vi.fn();
	const ready = Promise.withResolvers<void>();
	let unmount: (() => void) | undefined;
	let requests = 0;
	const ref = connectReference(
		contract,
		"note",
		{
			async call(request) {
				if (request.op !== "read") return null;
				if (++requests === 1) unmount = ref.subscribe(() => {});
				return { kind: "snapshot", token: "saved", value: 1 };
			},
		},
		{ subscribe: () => detach },
	);
	const first = ref.subscribe(ready.resolve);
	await ready.promise;
	first();
	unmount?.();
	await ref.release();
	expect.soft(requests).toBe(1);
	expect(detach).toHaveBeenCalledOnce();
});

it("reports disconnect cleanup failures, continues revocation and rejects an explicit release error", async () => {
	const errors: unknown[] = [];
	const host = createReferenceHost(contract, { onReleaseError: (error) => errors.push(error) });
	const second = vi.fn(async () => {
		throw Error("second");
	});
	const failure = () => {
		throw Error("first");
	};
	const key = host.publish(() => undefined, failure);
	await expect(host.call({ op: "release", key })).rejects.toThrow("first");
	const other = host.publish(() => undefined, failure);
	host.publish(() => undefined, second);
	host.close();
	host.revoke(other);
	await nextTurn();
	expect(second).toHaveBeenCalledOnce();
	expect(errors).toEqual([new Error("first"), new Error("second")]);
});

it("cancels one change without releasing the reference or stopping later calls", async () => {
	const stopped = new AbortController();
	const waiting = Promise.withResolvers<number>();
	let active: AbortSignal | undefined;
	const reference = connectReference(contract, "item", {
		async call(request, signal) {
			if (request.op !== "change") return null;
			if (request.input === 2) return 2;
			active = signal;
			return waiting.promise;
		},
	});
	try {
		const pending = reference.change(1, stopped.signal);
		stopped.abort(Error("cancel change"));
		expect(active?.aborted).toBe(true);
		await expect(pending).rejects.toBe(stopped.signal.reason);
		await expect(reference.change(2)).resolves.toBe(2);
	} finally {
		waiting.resolve(1);
		await reference.release();
	}
});
