import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import {
	defineObject,
	provideObject,
	openObject,
	ObjectHost,
	forwardObject,
	ObjectUnavailable,
} from "@tome/spine/objects";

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
