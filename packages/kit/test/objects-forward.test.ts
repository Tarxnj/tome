import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import {
	defineObject,
	provideObject,
	openObject,
	ObjectHost,
	forwardObject,
	ObjectUnavailable,
	type SuspendObject,
} from "@tome/kit/objects";

const task = defineObject({
	name: "task",
	version: 1,
	key: Type.String(),
	view: Type.String(),
	methods: { set: { input: Type.String(), result: Type.Null() } },
});

it("forwards one object per principal, scopes every method and releases upstream leases", async () => {
	const actions: string[] = [];
	let text = "initial";
	let writable = false;
	const origin = new ObjectHost([
		provideObject<typeof task, string>(task, {
			allow: ({ key, principal }) => key === `${principal}/item`,
			open: ({ principal }) => ({
				read: () => text,
				methods: {
					set: (s) => {
						actions.push(principal);
						text = s;
						return null;
					},
				},
			}),
		}),
	]);
	const source = origin.connect("riley");
	const elsewhere = origin.connect("riley");
	const visitors = origin.presence(task, "riley/item", (who) => who);
	const present = vi.fn(visitors.getSnapshot);
	const unwatch = visitors.subscribe(present);
	const gateway = new ObjectHost([
		forwardObject<typeof task, string>(task, {
			allow: ({ principal, key, action }) =>
				principal === "mobile" && key === "alias" && (action === "read" || writable),
			resolve: () => ({ link: source, key: "riley/item" }),
		}),
	]);
	const phone = gateway.connect("mobile");
	try {
		await expect(openObject(gateway.connect("stranger"), task, "alias")).rejects.toThrow();
		await expect(openObject(phone, task, "riley/item")).rejects.toThrow();
		const view = await openObject(phone, task, "alias");
		expect(view.getSnapshot()).toMatchObject({ value: "initial" });
		await expect(view.call("set", "bad")).rejects.toThrow();
		expect(actions).toEqual([]);
		const other = await openObject(elsewhere, task, "riley/item");
		await other.call("set", "edited");
		await vi.waitFor(() => expect(view.getSnapshot()).toMatchObject({ value: "edited" }));
		writable = true;
		await view.call("set", "allowed");
		expect(actions).toEqual(["riley", "riley"]);
		const active = visitors.getSnapshot();
		expect(active).toHaveLength(2);
		expect(visitors.getSnapshot()).toBe(active);
		expect(present).toHaveReturnedWith(active);
		unwatch();
		present.mockClear();
		await view.release();
		expect(visitors.getSnapshot()).toHaveLength(1);
		expect(present).not.toHaveBeenCalled();
		const again = await openObject(phone, task, "alias");
		source.close();
		await vi.waitFor(() => expect(again.getSnapshot().status).toBe("unavailable"));
		await expect(again.call("set", "stale")).rejects.toThrow();
		expect(elsewhere.signal.aborted).toBe(false);
	} finally {
		await gateway.close();
		await origin.close();
	}
});

it("keeps an upstream denial or exception opaque and drops a result if authority changed", async () => {
	const entered = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let enabled = true;
	const origin = new ObjectHost([
		provideObject(task, {
			allow: ({ key }) => key === "allowed",
			open: () => ({
				read: () => "visible",
				methods: {
					set: async (text) => {
						if (text === "throws") throw new Error("private location");
						entered.resolve();
						await finish.promise;
						return null;
					},
				},
			}),
		}),
	]);
	const source = origin.connect(null);
	const gateway = new ObjectHost([
		forwardObject(task, {
			allow: () => enabled,
			resolve: ({ key }) => ({ link: source, key }),
		}),
	]);
	const link = gateway.connect(null);
	try {
		await expect(openObject(link, task, "denied")).rejects.toBeInstanceOf(ObjectUnavailable);
		const ref = await openObject(link, task, "allowed");
		await expect(ref.call("set", "throws")).rejects.toBeInstanceOf(ObjectUnavailable);
		const write = ref.call("set", "once");
		await entered.promise;
		enabled = false;
		finish.resolve();
		await expect(write).rejects.toThrow();
	} finally {
		finish.resolve();
		await gateway.close();
		await origin.close();
	}
});

it("drops the remote cursor on a failed read and reports a refused release without leaking upstream data", async () => {
	const errors: unknown[] = [];
	let closing = false;
	const link = {
		signal: new AbortController().signal,
		subscribe: () => () => {},
		close() {
			closing = true;
		},
		async call(request: { op: string }) {
			if (request.op === "open") return "remote-handle";
			throw Error("private upstream details");
		},
	};
	const gateway = new ObjectHost(
		[forwardObject(task, { allow: () => true, resolve: () => ({ link, key: "origin" }) })],
		{ onError: (error) => errors.push(error) },
	);
	try {
		const connection = gateway.connect(null);
		await expect(openObject(connection, task, "proxy")).rejects.toThrow();
		await expect.poll(() => errors.length).toBe(1);
		expect(errors[0]).toBeInstanceOf(ObjectUnavailable);
		expect(String(errors[0])).not.toContain("private upstream");
		expect(closing).toBe(false);
	} finally {
		await gateway.close();
	}
});

it.each(["direct", "forwarded"])("returns a %s lease when the subscription cannot be established", async (mode) => {
	const upstream = new ObjectHost(
		[provideObject(task, { allow: () => true, open: () => ({ read: () => "data", methods: { set: () => null } }) })],
		{ limit: 1 },
	);
	const link = upstream.connect("owner");
	const broken = {
		...link,
		subscribe: () => {
			throw Error("transport details");
		},
	};
	const through = new ObjectHost([
		forwardObject(task, { allow: () => true, resolve: () => ({ link: broken, key: "one" }) }),
	]);
	try {
		const source = mode === "direct" ? broken : through.connect("visitor");
		await expect(openObject(source, task, "one")).rejects.toThrow(ObjectUnavailable);
		expect(link.signal.aborted).toBe(false);
		const next = await openObject(link, task, "two");
		expect(next.getSnapshot()).toEqual({ status: "ready", value: "data" });
		await next.release();
	} finally {
		await through.close();
		await upstream.close();
	}
});

it("cancels a forwarded view on upstream revocation, independent of other leases", async () => {
	const service = provideObject(task, {
		allow: () => true,
		open: ({ key }) => ({ read: () => key, methods: { set: () => null } }),
	});
	const upstream = new ObjectHost([service]);
	const link = upstream.connect(null);
	const gateway = new ObjectHost([forwardObject(task, { allow: () => true, resolve: ({ key }) => ({ link, key }) })]);
	try {
		const local = gateway.connect(null);
		const original = await openObject(local, task, "one");
		const another = await openObject(local, task, "two");
		const changed = vi.fn();
		const off = original.subscribe(changed);
		try {
			upstream.invalidate(task, "two");
			await another.refresh();
			expect(changed).not.toHaveBeenCalled();
			await upstream.replace([]);
			await expect.poll(() => original.getSnapshot().status).toBe("unavailable");
			expect(another.getSnapshot().status).toBe("unavailable");
			await expect(original.call("set", "late")).rejects.toThrow();
		} finally {
			off();
			await original.release();
			await another.release();
		}
	} finally {
		await gateway.close();
		await upstream.close();
	}
});
it("rejects an upstream that closes during registration", async () => {
	const origin = new ObjectHost([
		provideObject(task, { allow: () => true, open: () => ({ read: () => "old", methods: { set: () => null } }) }),
	]);
	const link = origin.connect(null);
	const closed = {
		...link,
		subscribe() {
			link.close();
			return () => {};
		},
	};
	const gateway = new ObjectHost([
		forwardObject(task, { allow: () => true, resolve: () => ({ link: closed, key: "one" }) }),
	]);
	try {
		await expect(openObject(gateway.connect(null), task, "one")).rejects.toThrow(/unavailable/i);
	} finally {
		await gateway.close();
		await origin.close();
	}
});

it("disconnects the source if it refuses to return an unobserved lease", async () => {
	const lost = vi.fn();
	const source = new ObjectHost([
		forwardObject(task, {
			allow: () => true,
			resolve: () => ({
				key: "one",
				link: {
					signal: new AbortController().signal,
					close: lost,
					subscribe() {
						throw Error("could not subscribe");
					},
					async call(req) {
						if (req.op === "open") return "lease";
						throw Error("could not release");
					},
				},
			}),
		}),
	]);
	try {
		await expect(openObject(source.connect(null), task, "one")).rejects.toThrow(ObjectUnavailable);
		expect(lost).toHaveBeenCalledOnce();
	} finally {
		await source.close();
	}
});

const notebook = defineObject({
	name: "notes",
	version: 1,
	key: Type.Null(),
	view: Type.Null(),
	methods: {},
	keyed: { entry: { key: Type.Integer(), value: Type.String() } },
});

it.each([false, true])(
	"keeps forwarded members independent in one lifetime after an opening failure (%s)",
	async (retry) => {
		const host = new ObjectHost([
			provideObject(notebook, {
				allow: () => true,
				open: () => ({ read: () => null, methods: {}, keyed: { entry: (i) => `entry ${i}` } }),
			}),
		]);
		const source = host.connect(null);
		let attempts = 0,
			releases = 0;
		const service = forwardObject(notebook, {
			allow: () => true,
			resolve: () => ({
				key: null,
				link: {
					...source,
					call: async (request, signal) => {
						if (request.op === "observe" && ++attempts === 1 && retry) throw Error("transient");
						if (request.op === "release") releases++;
						return source.call(request, signal);
					},
				},
			}),
		});
		const binding = service.bind(null, null, vi.fn());
		const lease = new AbortController();
		const read = (i: number) =>
			binding.readMember?.({ kind: "keyed", name: "entry", key: i }, new AbortController().signal, lease.signal);
		try {
			if (retry) await expect(read(1)).rejects.toThrow("Object unavailable");
			await expect(Promise.all([read(1), read(2), read(1)])).resolves.toEqual(["entry 1", "entry 2", "entry 1"]);
			expect(attempts).toBe(retry ? 3 : 2);
			lease.abort();
			expect(releases).toBe(2);
		} finally {
			await binding.close();
			await host.close();
		}
		expect(releases).toBe(3);
	},
);

it("keeps one-shot lookups private to the reader and cancels remote member subscriptions on release", async () => {
	const read = vi.fn((key: number) => String(key));
	const origin = new ObjectHost([
		provideObject(notebook, {
			allow: () => true,
			open: () => ({ read: () => null, methods: {}, keyed: { entry: read } }),
		}),
	]);
	const upstream = origin.connect(null);
	const release = vi.fn();
	const resolve = vi.fn(() => ({
		key: null,
		link: {
			...upstream,
			call(...args: Parameters<typeof upstream.call>) {
				if (args[0].op === "release") release();
				return upstream.call(...args);
			},
		},
	}));
	let allowed = false;
	const forwarded = forwardObject(notebook, {
		allow: () => true,
		resolve,
		permissions: { grants: () => (allowed ? ["page"] : []), keyed: { entry: "page" } },
	});
	const changed = vi.fn();
	const binding = forwarded.bind(null, null, changed);
	const member = { kind: "keyed" as const, name: "entry", key: 3 };
	const lookup = (scope?: AbortSignal) => binding.readMember?.(member, new AbortController().signal, scope);
	try {
		await expect(lookup()).rejects.toThrow(ObjectUnavailable);
		expect(resolve).not.toHaveBeenCalled();
		allowed = true;
		await expect(lookup()).resolves.toBe("3");
		expect(release).toHaveBeenCalledOnce();
		const reader = new AbortController();
		await expect(lookup(reader.signal)).resolves.toBe("3");
		origin.invalidate(notebook, null, member);
		await expect.poll(() => changed.mock.calls).toContainEqual([member]);
		expect(read).toHaveBeenCalledTimes(2);
		reader.abort();
		expect(release).toHaveBeenCalledTimes(2);
		changed.mockClear();
		origin.invalidate(notebook, null, member);
		allowed = false;
		await expect(lookup()).rejects.toThrow(ObjectUnavailable);
		expect(read).toHaveBeenCalledTimes(2);
		expect(changed).not.toHaveBeenCalledWith(member);
	} finally {
		await binding.close();
		await origin.close();
	}
	expect(release).toHaveBeenCalledTimes(3);
});

it.each(["resume", "remove", "error"] as const)(
	"settles synchronous route suspension on %s without leaving a paused client",
	async (mode) => {
		let suspend: SuspendObject | undefined;
		const origin = new ObjectHost([
			provideObject(task, {
				allow: () => true,
				open: ({ key }) => ({ read: () => key, methods: { set: () => null } }),
			}),
		]);
		let previous = "before";
		const host = new ObjectHost([
			forwardObject(task, {
				allow: () => true,
				resolve(access) {
					suspend = access.suspend;
					return { link: origin.connect(null, { signal: access.signal }), key: previous };
				},
			}),
		]);
		const view = await openObject(host.connect(null), task, "view");
		const retire = vi.fn();
		try {
			expect(view.getSnapshot()).toEqual({ status: "ready", value: "before" });
			previous = "after";
			expect(suspend).toBeDefined();
			suspend?.((settle) => {
				if (mode === "error") throw new Error("worker is gone");
				settle(mode === "resume");
				// The route may finish reporting an earlier disconnect after it has already resumed.
				settle(mode !== "resume");
				return retire;
			});
			if (mode === "resume") {
				expect(view.isPaused?.()).toBe(true);
				host.invalidate(task, "view");
				await expect(view.call("set", "stale")).rejects.toThrow("Object unavailable");
			}
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(view.isPaused?.()).toBe(false);
			expect(view.getSnapshot()).toEqual(
				mode === "resume" ? { status: "ready", value: "after" } : { status: "unavailable" },
			);
			expect(retire).toHaveBeenCalledTimes(mode === "error" ? 0 : 1);
		} finally {
			await view.release();
			const after = vi.fn();
			view.subscribe(after)();
			expect(after).not.toHaveBeenCalled();
			await host.close();
			await origin.close();
		}
	},
);

it.each(["revoke", "late cancellation", "failed release"] as const)(
	"ends a forwarded key on %s and drops its remote lease",
	async (reason) => {
		const life = new AbortController();
		let allowed = true;
		const reads = vi.fn(() => "ok");
		const src = new ObjectHost([
			provideObject(notebook, {
				allow: ({ member }) => !member || allowed,
				open: () => ({ read: () => null, methods: {}, keyed: { entry: reads } }),
			}),
		]);
		const upstream = src.connect(null);
		let handle: string | undefined;
		const revoke = vi.fn();
		const released: string[] = [];
		const service = forwardObject(notebook, {
			allow: () => true,
			resolve: () => ({
				key: null,
				link: {
					...upstream,
					subscribe(listener) {
						if (handle && reason === "late cancellation") life.abort();
						return upstream.subscribe(listener);
					},
					async call(request, signal) {
						if (request.op === "release") {
							released.push(request.key);
							if (reason === "failed release" && handle === request.key) throw new Error("busy");
						}
						const result = await upstream.call(request, signal);
						if (request.op === "observe" && typeof result === "string") handle = result;
						return result;
					},
				},
			}),
		});
		const binding = service.bind(null, null, vi.fn(), revoke);
		const selector = { kind: "keyed", name: "entry", key: 2 } as const;
		try {
			const request = binding.readMember?.(selector, new AbortController().signal, life.signal);
			if (reason === "late cancellation") {
				await expect(request).rejects.toThrow(ObjectUnavailable);
				expect(reads).not.toHaveBeenCalled();
				expect(released).toEqual([handle]);
			} else {
				await expect(request).resolves.toBe("ok");
				if (reason === "revoke") {
					allowed = false;
					src.invalidate(notebook, null, selector);
				} else life.abort();
				await expect.poll(() => revoke.mock.calls.length).toBe(1);
				if (reason === "failed release") expect(upstream.signal.aborted).toBe(true);
			}
		} finally {
			life.abort();
			await binding.close();
			await src.close();
		}
		expect(released.filter((key) => key === handle)).toHaveLength(1);
	},
);
