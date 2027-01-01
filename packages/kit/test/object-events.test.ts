import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { Type } from "typebox";
import {
	ObjectClient,
	ObjectHost,
	ObjectUnavailable,
	defineObject,
	provideObject,
	type ObjectLink,
	type ObjectInstance,
} from "@tome/kit/objects";

const counter = defineObject({
	name: "counter",
	version: 1,
	key: Type.Null(),
	view: Type.Null(),
	methods: {},
	events: { sample: { value: Type.Integer({ minimum: 0 }) } },
});
const sample = { kind: "event", name: "sample" } as const;

function stream(
	start: NonNullable<ObjectInstance<typeof counter>["events"]>["sample"],
	allow: () => boolean | Promise<boolean> = () => true,
) {
	return provideObject(counter, {
		allow,
		open: () => ({ read: () => null, methods: {}, events: { sample: start } }),
	});
}

it("reports loading immediately for the first event listener and retires the old connection on replacement", async () => {
	let attach: ((link: ObjectLink) => void) | undefined;
	const stopped = vi.fn();
	const listeners = new Set<(n: number) => void>();
	const host = new ObjectHost([
		stream((emit) => {
			listeners.add(emit);
			return () => listeners.delete(emit);
		}),
	]);
	const client = new ObjectClient((connected) => {
		attach = connected;
		return stopped;
	});
	const seen: number[] = [],
		states: string[] = [];
	const off = client.on(
		counter,
		null,
		"sample",
		(value) => seen.push(value),
		(state) => states.push(state),
	);
	try {
		expect(states).toEqual(["loading"]);
		const first = host.connect(1);
		attach?.(first);
		await expect.poll(() => states).toEqual(["loading", "ready"]);
		const [old] = listeners;
		first.close();
		expect(states.at(-1)).toBe("unavailable");
		attach?.(host.connect(2));
		await expect.poll(() => states).toEqual(["loading", "ready", "unavailable", "loading", "ready"]);
		expect(listeners.size).toBe(1);
		old?.(1);
		for (const emit of listeners) emit(2);
		await expect.poll(() => seen).toEqual([2]);
	} finally {
		off();
		await host.close();
	}
	expect(stopped).toHaveBeenCalledOnce();
	expect(listeners.size).toBe(0);
});

it("waits for the listener acknowledgement even when the link reports availability immediately", async () => {
	const client = new ObjectClient();
	const started = Promise.withResolvers<void>();
	const armed = Promise.withResolvers<null>();
	const states: string[] = [];
	const calls: string[] = [];
	client.connect({
		signal: new AbortController().signal,
		async call(request) {
			calls.push(request.op);
			if (request.op === "observe") return "lease";
			if (request.op === "listen") {
				started.resolve();
				return armed.promise;
			}
			return null;
		},
		subscribe(listener) {
			listener({ kind: "changed", key: "lease", paused: false });
			return () => {};
		},
		close() {},
	});
	const off = client.on(counter, null, "sample", vi.fn(), (state) => states.push(state));
	try {
		await started.promise;
		expect(states).toEqual(["loading"]);
		armed.resolve(null);
		await expect.poll(() => states).toEqual(["loading", "ready"]);
	} finally {
		armed.resolve(null);
		off();
		client.close();
	}
	expect(calls).toEqual(["observe", "listen", "release"]);
});

it("ignores a buffered event if the last listener leaves during registration", async () => {
	const client = new ObjectClient();
	const calls: string[] = [];
	const receive = vi.fn();
	const detach = vi.fn();
	const states: string[] = [];
	client.connect({
		signal: new AbortController().signal,
		async call(request) {
			calls.push(request.op);
			return request.op === "observe" ? "lease" : null;
		},
		subscribe(notify) {
			off();
			notify({ kind: "event", key: "lease", value: 1 });
			return detach;
		},
		close() {},
	});
	const off = client.on(counter, null, "sample", receive, (state) => states.push(state));
	try {
		await nextTurn();
		expect(states).toEqual(["loading"]);
		expect(receive).not.toHaveBeenCalled();
		expect(detach).toHaveBeenCalledOnce();
		expect(calls).toEqual(["observe", "release"]);
	} finally {
		off();
		client.close();
	}
});

it("cleans up synchronous revocation without reporting two failures to an observer", async () => {
	const client = new ObjectClient();
	const released = vi.fn(),
		detached = vi.fn();
	client.connect({
		signal: new AbortController().signal,
		async call(request) {
			if (request.op === "observe") return "lease";
			if (request.op === "release") released();
			return null;
		},
		subscribe(listener) {
			listener({ kind: "revoked", key: "lease" });
			return detached;
		},
		close() {},
	});
	const states: string[] = [];
	const off = client.on(
		counter,
		null,
		"sample",
		() => {},
		(state) => states.push(state),
	);
	try {
		await expect.poll(() => detached).toHaveBeenCalledOnce();
		expect(released).toHaveBeenCalledOnce();
		expect(states).toEqual(["loading", "unavailable"]);
	} finally {
		off();
		client.close();
	}
});

it.each(["bad value", "overflow"] as const)(
	"discards pending events on %s and ends delivery exactly once",
	async (reason) => {
		const detach = vi.fn(),
			revoke = vi.fn(),
			listener = vi.fn();
		const bound = stream((emit) => {
			if (reason === "bad value") emit(-1);
			else for (let i = 0; i < 257; i++) emit(i);
			return detach;
		}).bind(null, null, revoke);
		try {
			await expect(bound.listen?.(sample, listener, new AbortController().signal)).rejects.toBeInstanceOf(
				ObjectUnavailable,
			);
		} finally {
			await bound.close();
		}
		expect(detach).toHaveBeenCalledOnce();
		expect(revoke).toHaveBeenCalledOnce();
		expect(listener).not.toHaveBeenCalled();
	},
);

it("ends delivery once when multiple pending events lose permission together", async () => {
	let send: ((n: number) => void) | undefined;
	const detach = vi.fn(),
		revoke = vi.fn(),
		listener = vi.fn();
	let allowed = true;
	const bound = stream(
		(emit) => {
			send = emit;
			return detach;
		},
		() => allowed,
	).bind(null, null, vi.fn(), revoke);
	try {
		const off = await bound.listen?.(sample, listener, new AbortController().signal);
		send?.(1);
		send?.(2);
		allowed = false;
		await nextTurn();
		expect(detach).toHaveBeenCalledOnce();
		expect(revoke).toHaveBeenCalledOnce();
		off?.();
	} finally {
		await bound.close();
	}
	expect(listener).not.toHaveBeenCalled();
	expect(detach).toHaveBeenCalledOnce();
	expect(revoke).toHaveBeenCalledOnce();
});

it("never revokes an object when its subscriber has already left", async () => {
	const detach = vi.fn(),
		revoke = vi.fn(),
		listener = vi.fn();
	const request = new AbortController();
	const ready = Promise.withResolvers<(n: number) => void>();
	const started = Promise.withResolvers<true>();
	const allow = Promise.withResolvers<boolean>();
	let opening = true;
	const bound = stream(
		(emit) => {
			ready.resolve(emit);
			return detach;
		},
		() => {
			if (opening) return true;
			started.resolve(true);
			return allow.promise;
		},
	).bind(null, null, vi.fn(), revoke);
	try {
		await bound.listen?.(sample, listener, request.signal);
		opening = false;
		(await ready.promise)(1);
		await started.promise;
		request.abort();
		allow.resolve(false);
	} finally {
		await bound.close();
	}
	expect(listener).not.toHaveBeenCalled();
	expect(detach).toHaveBeenCalledOnce();
	expect(revoke).not.toHaveBeenCalled();
});

it("revokes only the listener that fails to start and keeps the other one live", async () => {
	const senders = new Set<(n: number) => void>();
	let fails = true;
	const host = new ObjectHost([
		stream((emit) => {
			if (fails) {
				fails = false;
				throw Error("busy");
			}
			senders.add(emit);
			return () => senders.delete(emit);
		}),
	]);
	const client = new ObjectClient();
	const history: string[][] = [[], []];
	const seen: number[] = [];
	client.connect(host.connect(1));
	const stops = history.map((states) =>
		client.on(
			counter,
			null,
			"sample",
			(value) => seen.push(value),
			(state) => states.push(state),
		),
	);
	try {
		await expect.poll(() => history.map((events) => events.at(-1)).sort()).toEqual(["ready", "unavailable"]);
		expect(senders.size).toBe(1);
		for (const emit of senders) emit(9);
		await expect.poll(() => seen).toEqual([9]);
	} finally {
		for (const stop of stops) stop();
		await host.close();
	}
	expect(senders.size).toBe(0);
});

it("releases a listener that has no event selector without opening the event source", async () => {
	const start = vi.fn(() => vi.fn());
	const host = new ObjectHost([stream(start)]);
	const link = host.connect(null);
	try {
		const key = await link.call({ op: "open", type: counter.name, version: 1, key: null });
		if (typeof key !== "string") throw Error("Missing handle");
		await expect(link.call({ op: "listen", key })).rejects.toBeInstanceOf(ObjectUnavailable);
		await expect(link.call({ op: "read", key })).rejects.toThrow();
		expect(start).not.toHaveBeenCalled();
	} finally {
		await host.close();
	}
});

it("interrupts event setup when the handler is detached before its listener resolves", async () => {
	const started = Promise.withResolvers<true>();
	const done = Promise.withResolvers<() => void>();
	const detach = vi.fn(),
		revoke = vi.fn();
	const request = new AbortController();
	const bound = stream(() => {
		started.resolve(true);
		return done.promise;
	}).bind(null, null, revoke);
	try {
		const pending = bound.listen?.(sample, () => {}, request.signal);
		await started.promise;
		request.abort();
		done.resolve(detach);
		await expect(pending).rejects.toBeInstanceOf(ObjectUnavailable);
		expect(detach).toHaveBeenCalledOnce();
		expect(revoke).not.toHaveBeenCalled();
	} finally {
		done.resolve(detach);
		await bound.close();
	}
});

it("does not revoke the connection twice when detaching a failed source cancels its request", async () => {
	const request = new AbortController();
	const detach = vi.fn(() => request.abort());
	const receive = vi.fn();
	const revoke = vi.fn();
	const attached = Promise.withResolvers<(value: number) => void>();
	const bound = stream((emit) => {
		attached.resolve(emit);
		return detach;
	}).bind(null, null, vi.fn(), revoke);
	try {
		await bound.listen?.(sample, receive, request.signal);
		const emit = await attached.promise;
		emit(-1);
		emit(1);
		await nextTurn();
	} finally {
		await bound.close();
	}
	expect(detach).toHaveBeenCalledOnce();
	expect(receive).not.toHaveBeenCalled();
	expect(revoke).not.toHaveBeenCalled();
});

it("rejects an event source that fails while its final permission check is pending", async () => {
	const checking = Promise.withResolvers<void>();
	const allowed = Promise.withResolvers<boolean>();
	const detach = vi.fn(),
		receive = vi.fn(),
		revoke = vi.fn();
	let send: ((n: number) => void) | undefined;
	const bound = stream(
		(emit) => {
			send = emit;
			emit(2);
			return detach;
		},
		() => {
			if (!send) return true;
			checking.resolve();
			return allowed.promise;
		},
	).bind(null, null, vi.fn(), revoke);
	try {
		const pending = bound.listen?.(sample, receive, new AbortController().signal);
		await checking.promise;
		send?.(-1);
		allowed.resolve(true);
		await expect(pending).rejects.toBeInstanceOf(ObjectUnavailable);
	} finally {
		allowed.resolve(true);
		await bound.close();
	}
	expect(detach).toHaveBeenCalledOnce();
	expect(revoke).toHaveBeenCalledOnce();
	expect(receive).not.toHaveBeenCalled();
});

it.each([true, false])("holds initial events until asynchronous setup succeeds (%s)", async (succeeds) => {
	const start = Promise.withResolvers<void>();
	const done = Promise.withResolvers<void>();
	const values: number[] = [];
	const detach = vi.fn();
	const bound = stream(async (emit) => {
		emit(1);
		emit(2);
		start.resolve();
		await done.promise;
		if (!succeeds) throw Error("Event source busy");
		return detach;
	}).bind(null, null, vi.fn());
	try {
		const pending = bound.listen?.(sample, (x) => values.push(Number(x)), new AbortController().signal);
		await start.promise;
		await nextTurn();
		expect.soft(values).toEqual([]);
		done.resolve();
		if (succeeds) await pending;
		else await expect(pending).rejects.toThrow("Event source busy");
		await nextTurn();
		expect(values).toEqual(succeeds ? [1, 2] : []);
	} finally {
		done.resolve();
		await bound.close();
	}
	expect(detach).toHaveBeenCalledTimes(succeeds ? 1 : 0);
});

it("stops an outstanding event check when the listener is released directly", async () => {
	const ready = Promise.withResolvers<(n: number) => void>();
	const checking = Promise.withResolvers<AbortSignal>();
	let paused = false;
	const service = provideObject(counter, {
		allow({ signal }) {
			if (!paused) return true;
			checking.resolve(signal);
			return new Promise<boolean>((resolve) =>
				signal.addEventListener("abort", () => resolve(false), { once: true }),
			);
		},
		open: () => ({
			read: () => null,
			methods: {},
			events: {
				sample(emit) {
					ready.resolve(emit);
					return vi.fn<() => void>();
				},
			},
		}),
	});
	const revoke = vi.fn();
	const listener = vi.fn();
	const bound = service.bind(null, null, vi.fn(), revoke);
	try {
		const off = await bound.listen?.(sample, listener, new AbortController().signal);
		paused = true;
		(await ready.promise)(1);
		const signal = await checking.promise;
		off?.();
		expect(signal.aborted).toBe(true);
		await nextTurn();
		expect(listener).not.toHaveBeenCalled();
		expect(revoke).not.toHaveBeenCalled();
	} finally {
		await bound.close();
	}
});

it.each(["paused", "revoked"] as const)(
	"preserves a %s notice received before event registration returns",
	async (mode) => {
		const client = new ObjectClient();
		const states: string[] = [];
		const seen: number[] = [];
		let send: Parameters<ObjectLink["subscribe"]>[0] | undefined;
		const stop = vi.fn();
		const release = vi.fn();
		client.connect({
			signal: new AbortController().signal,
			async call(request) {
				if (request.op === "observe") return "lease";
				if (request.op === "listen")
					send?.(
						mode === "paused"
							? { kind: "changed", key: "lease", paused: true }
							: { kind: "revoked", key: "lease" },
					);
				if (request.op === "release") release();
				return null;
			},
			subscribe(notify) {
				send = notify;
				return stop;
			},
			close() {},
		});
		const off = client.on(
			counter,
			null,
			"sample",
			(item) => seen.push(item),
			(state) => states.push(state),
		);
		try {
			await nextTurn();
			expect(states).toEqual(["loading", "unavailable"]);
			send?.({ kind: "event", key: "lease", value: 1 });
			expect(seen).toEqual([]);
			send?.({ kind: "changed", key: "lease", paused: false });
			send?.({ kind: "event", key: "lease", value: 2 });
			if (mode === "paused") {
				expect(states.at(-1)).toBe("ready");
				expect(seen).toEqual([2]);
			} else {
				expect(states.at(-1)).toBe("unavailable");
				expect(seen).toEqual([]);
			}
		} finally {
			off();
			client.close();
		}
		expect(release).toHaveBeenCalledOnce();
		expect(stop).toHaveBeenCalledOnce();
	},
);
