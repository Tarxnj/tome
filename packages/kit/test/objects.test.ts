import { Type } from "typebox";
import { expect, it } from "vitest";
import {
	defineObject,
	ObjectClient,
	ObjectHost,
	objectInbox,
	openObject,
	provideObject,
	serveObjects,
} from "@tome/kit/objects";

const counter = defineObject({
	name: "counter",
	version: 1,
	key: Type.String({ minLength: 1 }),
	view: Type.Object({ count: Type.Integer(), editable: Type.Boolean() }),
	methods: {
		add: { input: Type.Integer({ minimum: 1 }), result: Type.Integer() },
	},
});

type User = { name: string; editor: boolean };

function fixture() {
	const values = new Map<string, number>();
	const opened: string[] = [];
	const closed: string[] = [];
	const denied = new Set<string>();
	const service = (scale = 1) =>
		provideObject<typeof counter, User>(counter, {
			allow: ({ principal, action }) => !denied.has(principal.name) && (action === "read" || principal.editor),
			open({ principal, key }) {
				const id = `${principal.name}/${key}`;
				opened.push(id);
				return {
					read: () => ({ count: values.get(key) ?? 0, editable: principal.editor }),
					methods: {
						add(amount) {
							const next = (values.get(key) ?? 0) + scale * amount;
							values.set(key, next);
							return next;
						},
					},
					close() {
						closed.push(id);
					},
				};
			},
		});
	const host = new ObjectHost<User>([service()]);
	const alice = host.connect({ name: "alice", editor: true });
	const bob = host.connect({ name: "bob", editor: false });
	return { host, service, alice, bob, values, opened, closed, denied };
}

it("shares committed changes across clients, scopes the view by user, and releases the last handle", async () => {
	const { host, alice, bob, opened, closed } = fixture();
	try {
		const [first, second, friend, other] = await Promise.all([
			openObject(alice, counter, "a"),
			openObject(alice, counter, "a"),
			openObject(bob, counter, "a"),
			openObject(bob, counter, "b"),
		]);
		expect(opened.toSorted()).toEqual(["alice/a", "bob/a", "bob/b"]);
		expect(first.getSnapshot()).toEqual({ status: "ready", value: { count: 0, editable: true } });
		await expect(friend.call("add", 2)).rejects.toThrow();
		expect(await first.call("add", 3)).toBe(3);
		await expect.poll(() => friend.getSnapshot()).toEqual({ status: "ready", value: { count: 3, editable: false } });
		expect(second.getSnapshot()).toEqual(first.getSnapshot());
		expect(other.getSnapshot()).toEqual({ status: "ready", value: { count: 0, editable: false } });
		await first.release();
		await first.release();
		expect(first.getSnapshot()).toEqual({ status: "unavailable" });
		expect(closed).toEqual([]);
		await second.release();
		expect(closed).toEqual(["alice/a"]);
		host.revoke((user) => user.name === "bob");
		expect(friend.getSnapshot()).toEqual({ status: "unavailable" });
		expect(other.getSnapshot()).toEqual({ status: "unavailable" });
		await expect(openObject(bob, counter, "c")).rejects.toThrow();
	} finally {
		await host.close();
	}
	expect(closed.toSorted()).toEqual(opened.toSorted());
});

it("keeps current handles through a compatible reload and discards them on removal", async () => {
	const { host, alice, service, closed } = fixture();
	try {
		const ref = await openObject(alice, counter, "a");
		expect(await ref.call("add", 1)).toBe(1);
		await expect(host.replace([service(), service()])).rejects.toThrow(/duplicate/i);
		expect(await ref.call("add", 1)).toBe(2);
		await host.replace([service(3)]);
		expect(closed).toEqual(["alice/a"]);
		expect(await ref.call("add", 1)).toBe(5);
		expect(ref.getSnapshot()).toEqual({ status: "ready", value: { count: 5, editable: true } });
		await host.replace([]);
		expect(ref.getSnapshot()).toEqual({ status: "unavailable" });
		await expect(ref.call("add", 1)).rejects.toThrow();
		await expect(openObject(alice, counter, "a")).rejects.toThrow();
	} finally {
		await host.close();
	}
});

it("waits for a suspended object to resume before reading or writing its initial state", async ({ onTestFinished }) => {
	const { host, alice, closed } = fixture();
	onTestFinished(() => host.close());
	const calls: string[] = [];
	let key = "";
	let resume: (() => void) | undefined;
	const ref = await openObject(
		{
			...alice,
			async call(request, signal) {
				calls.push(request.op);
				const result = await alice.call(request, signal);
				if (request.op === "open" && typeof result === "string") key = result;
				return result;
			},
			subscribe(listener) {
				listener({ kind: "changed", key, paused: true });
				resume = () => listener({ kind: "changed", key, paused: false });
				return () => {
					resume = undefined;
				};
			},
		},
		counter,
		"one",
	);
	try {
		expect(ref.isPaused?.()).toBe(true);
		expect(ref.getSnapshot().status).toBe("unavailable");
		await expect(ref.call("add", 1)).rejects.toThrow();
		expect(calls).toEqual(["open"]);
		resume?.();
		await expect.poll(() => ref.getSnapshot().status).toBe("ready");
		expect(ref.isPaused?.()).toBe(false);
	} finally {
		await ref.release();
	}
	expect(calls).toEqual(["open", "read", "release"]);
	expect(resume).toBeUndefined();
	expect(closed).toEqual(["alice/one"]);
});

it("returns a handle even when detaching the link subscription fails", async () => {
	const { host, alice, closed } = fixture();
	try {
		const ref = await openObject(
			{
				...alice,
				subscribe(listener) {
					const detach = alice.subscribe(listener);
					let active = true;
					return () => {
						if (!active) return;
						active = false;
						detach();
						throw Error("Subscription closed");
					};
				},
			},
			counter,
			"one",
		);
		await ref.release();
		expect(closed).toEqual(["alice/one"]);
		expect(ref.getSnapshot()).toEqual({ status: "unavailable" });
	} finally {
		await host.close();
	}
});

it("closes a fresh authenticated link if the transport has already stopped", async () => {
	const { host, alice } = fixture();
	const inbox = objectInbox(() => {});
	inbox.close();
	try {
		expect(() => serveObjects(alice, inbox)).toThrow();
		expect(alice.signal.aborted).toBe(true);
	} finally {
		await host.close();
	}
});

it("clears a mounted view on sign-out even when the transport fails to close", async () => {
	const { host, alice, closed } = fixture();
	const client = new ObjectClient();
	client.connect({
		...alice,
		close: () => {
			throw Error("Transport busy");
		},
	});
	const view = client.view(counter, "one");
	const off = view.subscribe(() => {});
	try {
		await view.refresh();
		expect(view.getSnapshot().status).toBe("ready");
		client.close();
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		await expect.poll(() => closed).toEqual(["alice/one"]);
	} finally {
		off();
		await host.close();
	}
});

it("skips a cancelled call before entering a custom fallback", async () => {
	const { host, alice } = fixture();
	const client = new ObjectClient((_, offline) => {
		offline();
		return () => {};
	});
	const fallback = await openObject(alice, counter, "one");
	let starts = 0;
	const view = client.view(counter, "one", {
		fallback: () => ({
			...fallback,
			call(method, input) {
				starts++;
				return fallback.call(method, input);
			},
		}),
	});
	const stop = view.subscribe(() => {});
	try {
		const signal = AbortSignal.abort(Error("cancelled"));
		await expect(view.call("add", 1, { signal })).rejects.toBe(signal.reason);
		expect(starts).toBe(0);
	} finally {
		stop();
		client.close();
		await fallback.release();
		await host.close();
	}
});

it("rechecks permissions, rejects invalid values and ignores client claims about identity", async () => {
	const { host, alice, bob, values, denied } = fixture();
	try {
		const owner = await openObject(alice, counter, "a");
		await expect(owner.call("add", -1)).rejects.toThrow();
		await expect(openObject(alice, counter, "")).rejects.toThrow();
		await expect(openObject(alice, { ...counter, version: 2 }, "a")).rejects.toThrow();
		const key = await alice.call({ op: "open", type: "counter", version: 1, key: "a" });
		if (typeof key !== "string") throw new Error("Expected an object reference");
		await expect(bob.call({ op: "read", key })).rejects.toThrow();
		for (const input of [
			{ method: "add", input: -1 },
			{ method: "toString", input: 1 },
		]) {
			await expect(alice.call({ op: "change", key, input })).rejects.toThrow();
		}
		denied.add("alice");
		await expect(owner.call("add", 1)).rejects.toThrow();
		expect(owner.getSnapshot()).toEqual({ status: "unavailable" });
		await expect(openObject(alice, counter, "a")).rejects.toThrow();
		expect(values.size).toBe(0);
	} finally {
		await host.close();
	}
});

it("denies access before issuing handles and stops sending notices when a grant ends", async () => {
	const { host, alice, bob, denied } = fixture();
	const notices: string[] = [];
	bob.subscribe((event) => notices.push(event.kind));
	try {
		denied.add("bob");
		const request = { op: "open", type: "counter", version: 1, key: "a" } as const;
		await expect(bob.call(request)).rejects.toThrow();
		const owner = await openObject(alice, counter, "a");
		await owner.call("add", 1);
		expect(notices).toEqual([]);
		denied.clear();
		const read = await openObject(bob, counter, "a");
		denied.add("bob");
		await owner.call("add", 2);
		await expect.poll(() => read.getSnapshot().status).toBe("unavailable");
		await owner.call("add", 1);
		expect(notices).toEqual(["revoked"]);
	} finally {
		await host.close();
	}
});

it("aborts a pending call on disconnect and discards a late private failure", async () => {
	const started = Promise.withResolvers<AbortSignal>();
	const finish = Promise.withResolvers<number>();
	const service = provideObject(counter, {
		allow: () => true,
		open: () => ({
			read: () => ({ count: 1, editable: true }),
			methods: {
				add(_i, signal) {
					started.resolve(signal);
					return finish.promise;
				},
			},
		}),
	});
	const host = new ObjectHost([service]);
	const link = host.connect(null);
	const view = await openObject(link, counter, "key");
	const adding = view.call("add", 2);
	const signal = await started.promise;
	link.close();
	expect(signal.aborted).toBe(true);
	await expect(adding).rejects.not.toThrow("secret");
	finish.reject(new Error("secret"));
	await host.close();
	expect(view.getSnapshot().status).toBe("unavailable");
});

it("stops waiting for admission when the link closes before a custom call settles", async () => {
	const { host, alice } = fixture();
	const pending = Promise.withResolvers<unknown>();
	try {
		const opening = openObject({ ...alice, call: () => pending.promise }, counter, "a");
		alice.close();
		const result = await Promise.race([
			opening.catch((error: unknown) => error),
			new Promise((resolve) => setImmediate(() => resolve("still waiting"))),
		]);
		expect(result).toBe(alice.signal.reason);
	} finally {
		pending.reject(Error("late failure"));
		await host.close();
	}
});

it("cancels while admission is pending and releases a late handle without disconnecting the caller", async () => {
	const gate = Promise.withResolvers<boolean>();
	let first = true;
	const host = new ObjectHost(
		[
			provideObject(counter, {
				allow() {
					if (first) {
						first = false;
						return gate.promise;
					}
					return true;
				},
				open: () => ({ read: () => ({ count: 1, editable: true }), methods: { add: () => 1 } }),
			}),
		],
		{ limit: 1 },
	);
	try {
		const client = host.connect(null);
		const controller = new AbortController();
		const opening = openObject(client, counter, "a", { signal: controller.signal });
		controller.abort(new Error("No longer needed"));
		const outcome = await Promise.race([
			opening.then(
				() => "accepted",
				(error) => error.message,
			),
			new Promise((r) => setImmediate(() => r("blocked"))),
		]);
		gate.resolve(true);
		expect(outcome).toBe("No longer needed");
		await new Promise<void>((resolve) => setImmediate(resolve));
		const next = await openObject(client, counter, "b");
		expect(next.getSnapshot().status).toBe("ready");
	} finally {
		gate.resolve(true);
		await host.close();
	}
});
it("bounds grant checks during bursts and prevents a late read after a replacement", async () => {
	const admit = Promise.withResolvers<boolean>();
	const started = Promise.withResolvers<void>();
	let busy = false;
	let checks = 0;
	const service = provideObject(counter, {
		allow() {
			if (busy) {
				checks++;
				started.resolve();
				return admit.promise;
			}
			return true;
		},
		open: () => ({ read: () => ({ count: 1, editable: true }), methods: { add: () => 1 } }),
	});
	const host = new ObjectHost([service]);
	try {
		const view = await openObject(host.connect(null), counter, "a");
		busy = true;
		for (let i = 0; i < 1000; i++) host.invalidate(counter, "a");
		await started.promise;
		expect(checks).toBe(1);
		await host.replace([]);
		admit.resolve(true);
		expect(view.getSnapshot().status).toBe("unavailable");
	} finally {
		admit.resolve(true);
		await host.close();
	}
});

it("ends unfinished grant checks as their last handle or service goes away", async () => {
	let waiting = false;
	const gates: AbortSignal[] = [];
	const blocked = Promise.withResolvers<boolean>();
	const service = provideObject(counter, {
		allow: ({ signal }) => {
			if (!waiting) return true;
			gates.push(signal);
			return blocked.promise;
		},
		open: () => ({ read: () => ({ count: 1, editable: true }), methods: { add: () => 1 } }),
	});
	const host = new ObjectHost([service]);
	try {
		const link = host.connect(null);
		const first = await openObject(link, counter, "a");
		const second = await openObject(link, counter, "a");
		waiting = true;
		host.invalidate(counter, "a");
		await first.release();
		expect(gates[0]?.aborted).toBe(false);
		await second.release();
		expect(gates[0]?.aborted).toBe(true);
		const open = link.call({ op: "open", type: "counter", version: 1, key: "b" }).catch(() => null);
		expect(gates[1]?.aborted).toBe(false);
		await host.replace([]);
		expect(gates[1]?.aborted).toBe(true);
		await expect(open).resolves.toBeNull();
	} finally {
		blocked.resolve(true);
		await host.close();
	}
});

it("bounds concurrent admissions per connection before running asynchronous checks", async () => {
	const gate = Promise.withResolvers<boolean>();
	let grants = 0;
	const service = provideObject(counter, {
		allow() {
			grants++;
			return gate.promise;
		},
		open: () => ({ read: () => ({ count: 1, editable: false }), methods: { add: () => 1 } }),
	});
	const host = new ObjectHost([service], { limit: 2 });
	const one = host.connect(null),
		two = host.connect(null);
	const open = { op: "open", type: "counter", version: 1, key: "one" } as const;
	const pending = Promise.allSettled([...Array.from({ length: 10 }, () => one.call(open)), two.call(open)]);
	try {
		expect(grants).toBe(3);
		gate.resolve(true);
		expect((await pending).filter((item) => item.status === "fulfilled")).toHaveLength(3);
	} finally {
		gate.resolve(false);
		await host.close();
		await pending;
	}
});

it("does not activate stale selections or create subscriptions after host shutdown", async () => {
	expect(() => new ObjectHost([], { limit: 0 })).toThrow("handle limit");
	const { host, alice, service } = fixture();
	const presence = host.presence(counter, "item", (actor) => actor.name);
	const unsubscribe = presence.subscribe(() => {});
	const old = host.prepare([service(2)]);
	await host.replace([service(3)]);
	expect(() => old()).toThrow("unavailable");
	await host.close();
	await host.close();
	expect(() => host.prepare([])).toThrow("unavailable");
	expect(() => host.connect({ name: "late", editor: false })).toThrow("unavailable");
	presence.subscribe(() => {
		throw Error("late presence");
	})();
	alice.subscribe(() => {
		throw Error("late response");
	})();
	expect(presence.getSnapshot()).toEqual([]);
	unsubscribe();
});
it("retains the original handle across rejected duplicates, matching replacements and delayed invalidation", async () => {
	let oldNotify = () => {};
	const ready = Promise.withResolvers<boolean>();
	let admission = false;
	const original = provideObject(counter, {
		allow: () => (admission ? ready.promise : true),
		open: ({ invalidate }) => {
			oldNotify = invalidate;
			return { read: () => ({ count: 4, editable: false }), methods: { add: () => 0 } };
		},
	});
	const host = new ObjectHost([original], { limit: 1 });
	const link = host.connect(null);
	try {
		await expect(Reflect.apply(link.call, link, [null])).rejects.toThrow(/unavailable/i);
		const ref = await openObject(link, counter, "item");
		await expect(openObject(link, counter, "item")).rejects.toThrow(/limit/);
		expect(ref.getSnapshot()).toMatchObject({ value: { count: 4 } });
		await ref.release();
		oldNotify();
		admission = true;
		const second = openObject(link, counter, "item");
		await host.replace([original]);
		ready.resolve(true);
		const next = await second;
		await host.replace([original]);
		expect(next.getSnapshot().status).toBe("ready");
		await next.release();
	} finally {
		ready.resolve(false);
		await host.close();
	}
});
it("rejects non-string contract names, invalid handles and revoked subscriptions", async () => {
	expect(() => Reflect.apply(defineObject, undefined, [{ ...counter, name: null }])).toThrow(/invalid object/i);
	const { host, alice } = fixture();
	try {
		await expect(openObject({ ...alice, call: async () => null }, counter, "item")).rejects.toThrow("unavailable");
		const link = {
			...alice,
			subscribe: () => {
				alice.close();
				return () => {};
			},
		};
		await expect(openObject(link, counter, "item")).rejects.toThrow();
	} finally {
		await host.close();
	}
});
it("rejects a method missing at runtime instead of dispatching through a prototype", async () => {
	const methods = { add: () => 3 };
	const service = provideObject(counter, {
		allow: () => true,
		open: () => ({ read: () => ({ count: 3, editable: true }), methods }),
	});
	const bound = service.bind(null, "one", () => {});
	const signal = new AbortController().signal;
	try {
		expect(await bound.change({ method: "add", input: 1 }, signal)).toBe(3);
		Reflect.deleteProperty(methods, "add");
		await expect(bound.change({ method: "add", input: 1 }, signal)).rejects.toThrow("unavailable");
	} finally {
		await bound.close();
	}
});

it("ends the caller's wait if cancellation arrives during the read after a write", async () => {
	const reading = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let count = 0;
	const host = new ObjectHost([
		provideObject(counter, {
			allow: () => true,
			open: () => ({
				async read() {
					if (count) {
						reading.resolve();
						await finish.promise;
					}
					return { count, editable: true };
				},
				methods: {
					add(amount) {
						count += amount;
						return count;
					},
				},
			}),
		}),
	]);
	try {
		const view = await openObject(host.connect(null), counter, "a");
		const stop = new AbortController();
		const pending = view.call("add", 1, { signal: stop.signal });
		await reading.promise;
		stop.abort(Error("cancel add"));
		const outcome = await Promise.race([
			pending.catch((error: unknown) => error),
			new Promise((resolve) => setImmediate(() => resolve("still waiting"))),
		]);
		finish.resolve();
		expect(outcome).toBe(stop.signal.reason);
		await view.refresh();
		expect(view.getSnapshot()).toMatchObject({ value: { count: 1 } });
	} finally {
		finish.resolve();
		await host.close();
	}
});

it.each(
	(["read", "change", "invoke"] as const).flatMap((op) => [
		{ op, fails: false },
		{ op, fails: true },
	]),
)("drops a delayed $op result after compatible service replacement (fails=$fails)", async ({ op, fails }) => {
	const started = Promise.withResolvers<AbortSignal>();
	const finish = Promise.withResolvers<void>();
	async function pending(signal: AbortSignal) {
		started.resolve(signal);
		await finish.promise;
		if (fails) throw new Error("Old response text");
	}
	const host = new ObjectHost([
		{
			contract: counter,
			canRead: async () => true,
			bind: () => ({
				async read(signal) {
					await pending(signal);
					return { count: 1, editable: true };
				},
				async change(_input, signal) {
					await pending(signal);
					return 1;
				},
				async close() {},
			}),
		},
	]);
	const link = host.connect(null);
	try {
		const key = await link.call({ op: "open", type: counter.name, version: counter.version, key: "a" });
		if (typeof key !== "string") throw new Error("Expected an object handle");
		const input = { method: "add", input: 1 };
		const call = link.call(
			op === "read" ? { op, key } : op === "invoke" ? { op, key, ...input } : { op, key, input },
		);
		const signal = await started.promise;
		await host.replace([
			provideObject(counter, {
				allow: () => true,
				open: () => ({ read: () => ({ count: 7, editable: false }), methods: { add: () => 7 } }),
			}),
		]);
		expect(signal.aborted).toBe(true);
		await expect(call).rejects.toThrow(/unavailable/i);
		finish.resolve();
		await expect(link.call({ op: "read", key })).resolves.toMatchObject({ value: { count: 7 } });
	} finally {
		finish.resolve();
		await host.close();
	}
});

it("holds writes after a failed refresh until that view recovers", async () => {
	const { host, alice, values } = fixture();
	let offline = false;
	try {
		const view = await openObject(
			{
				...alice,
				call: (request, signal) =>
					offline && request.op === "read"
						? Promise.reject(new Error("Connection lost"))
						: alice.call(request, signal),
			},
			counter,
			"shared",
		);
		offline = true;
		await view.refresh();
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		await expect(view.call("add", 1)).rejects.toThrow();
		expect(values.has("shared")).toBe(false);
		offline = false;
		await view.refresh();
		expect(view.getSnapshot()).toMatchObject({ status: "ready", value: { count: 0 } });
		await expect(view.call("add", 2)).resolves.toBe(2);
		await view.release();
	} finally {
		await host.close();
	}
});
