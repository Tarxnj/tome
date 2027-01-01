import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import {
	defineObject,
	provideObject,
	ObjectClient,
	ObjectHost,
	connectObjects,
	serveObjects,
	objectInbox,
	openObject,
	type ObjectMember,
	type ObjectRules,
} from "@tome/kit/objects";

const board = defineObject({
	name: "board",
	version: 1,
	key: Type.String(),
	view: Type.Object({ title: Type.String(), draft: Type.Optional(Type.String()) }),
	methods: { publish: { input: Type.String(), result: Type.String() } },
	fields: { title: { value: Type.String() }, draft: { value: Type.String() } },
	keyed: { card: { key: Type.Integer({ minimum: 1 }), value: Type.String() } },
	queries: { page: { input: Type.Object({ limit: Type.Integer({ minimum: 1 }) }), value: Type.Array(Type.String()) } },
	events: { note: { value: Type.String() } },
});

it.each(["cancel", "close", "revoke"])("does not start a handler after %s during authorization", async (reason) => {
	const late: string[] = [];
	const started = new Set<string>();
	// Move interruption across the asynchronous handoffs, including the gap after a successful check.
	for (let turn = 0; turn < 40; turn++) {
		const request = new AbortController();
		let interrupted = false;
		let listeners = 0;
		let revoke = () => {};
		function begin(kind: string) {
			started.add(kind);
			if (interrupted) late.push(kind);
		}
		const bound = provideObject(board, {
			allow: () => true,
			permissions: {
				grants: () => [],
				subscribe(_, notify) {
					revoke = notify;
					return () => {};
				},
			},
			open() {
				begin("open");
				return {
					read() {
						begin("read");
						return { title: "one" };
					},
					methods: {
						publish(value) {
							begin("publish");
							return value;
						},
					},
					events: {
						note() {
							begin("note");
							listeners++;
							return () => {
								listeners--;
							};
						},
					},
				};
			},
		}).bind(null, "shared", vi.fn());
		if (!bound.listen) throw new Error("No listener on the board");
		const done = Promise.allSettled([
			bound.read(request.signal),
			bound.change({ method: "publish", input: "title" }, request.signal),
			bound.listen({ kind: "event", name: "note" }, vi.fn(), request.signal),
		]);
		for (let tick = 0; tick < turn; tick++) await Promise.resolve();
		interrupted = true;
		if (reason === "cancel") request.abort();
		else if (reason === "close") await bound.close();
		else revoke();
		await done;
		await bound.close();
		expect(listeners).toBe(0);
	}
	expect(started).toEqual(new Set(["open", "read", "publish", "note"]));
	expect(late).toEqual([]);
});

function fixture() {
	const grants = new Map([
		["writer", new Set(["draft", "post", "edit"])],
		["guest", new Set<string>()],
	]);
	const listeners = new Map<string, Set<() => void>>();
	const events = new Set<(value: string) => void>();
	const cards = ["first", "second"];
	const getCard = vi.fn((id: number) => cards[id - 1] ?? "absent");
	const read = vi.fn(() => ({ title: "one", draft: "private" }));
	const action = vi.fn((value: string) => value);
	const service = provideObject<typeof board, string>(board, {
		allow: ({ principal }) => grants.has(principal),
		permissions: {
			grants: ({ principal }) => grants.get(principal) ?? [],
			fields: { title: true, draft: "draft" },
			view: { draft: "draft" },
			methods: { publish: { all: ["post", { any: ["edit", "admin"] }] } },
			events: { note: "draft" },
			subscribe({ principal }, changed) {
				const group = listeners.get(principal) ?? new Set<() => void>();
				listeners.set(principal, group);
				group.add(changed);
				return () => group.delete(changed);
			},
		},
		open: () => ({
			read,
			methods: { publish: action },
			fields: { title: () => "one", draft: () => "private" },
			keyed: { card: getCard },
			queries: { page: ({ limit }) => cards.slice(0, limit) },
			events: {
				note(emit) {
					events.add(emit);
					return () => events.delete(emit);
				},
			},
		}),
	});
	const host = new ObjectHost([service]);
	const frames: object[] = [];
	const connect = (who: string) => {
		const client = objectInbox((frame) => server.receive(frame));
		const server = objectInbox((frame) => {
			frames.push(frame);
			client.receive(frame);
		});
		serveObjects(host.connect(who), server);
		return connectObjects(client);
	};
	return { host, grants, listeners, events, getCard, read, action, connect, frames, cards, service };
}

it("subscribes to independent keys, fields and queries and invalidates only the selected rows", async () => {
	const { host, connect, cards, getCard, read } = fixture();
	const client = new ObjectClient();
	client.connect(connect("guest"));
	const title = client.field(board, "a", "title");
	const first = client.keyed(board, "a", "card", 1);
	const other = client.keyed(board, "a", "card", 2);
	const page = client.query(board, "a", "page", { limit: 1 });
	const dispose = [title, first, other, page].map((view) => view.subscribe(() => {}));
	try {
		await expect.poll(() => page.getSnapshot()).toEqual({ status: "ready", value: ["first"] });
		expect(title.getSnapshot()).toEqual({ status: "ready", value: "one" });
		expect(getCard).toHaveBeenCalledTimes(2);
		cards[1] = "updated";
		host.invalidate(board, "a", { kind: "keyed", name: "card", key: 2 });
		await expect.poll(() => other.getSnapshot()).toEqual({ status: "ready", value: "updated" });
		expect(first.getSnapshot()).toEqual({ status: "ready", value: "first" });
		expect(getCard).toHaveBeenCalledTimes(3);
		expect(read).not.toHaveBeenCalled();
		expect(() => client.keyed(board, "a", "card", 0)).toThrow();
		expect(() => client.query(board, "a", "page", { limit: 0 })).toThrow();
		client.connect(connect("writer"));
		expect(other.getSnapshot().status).toBe("loading");
		await expect.poll(() => other.getSnapshot()).toEqual({ status: "ready", value: "updated" });
	} finally {
		for (const stop of dispose) stop();
		expect(title.getSnapshot().status).toBe("loading");
		client.close();
		await host.close();
	}
});
it("projects the view on the host and rejects forbidden member reads, events and calls on the wire", async () => {
	const { host, connect, events, frames, action } = fixture();
	const guest = connect("guest");
	try {
		const ref = await openObject(guest, board, "a");
		expect(ref.getSnapshot()).toEqual({ status: "ready", value: { title: "one" } });
		await expect(ref.call("publish", "test")).rejects.toThrow();
		expect(action).not.toHaveBeenCalled();
		const observe = (member: ObjectMember) =>
			guest.call({ op: "observe", member, key: "a", type: "board", version: 1 });
		for (const member of [
			{ kind: "event", name: "note" },
			{ kind: "field", name: "draft" },
			{ kind: "query", name: "absent", input: {} },
		] as const) {
			await expect(observe(member)).rejects.toThrow();
		}
		expect(events.size).toBe(0);
		const key = await observe({ kind: "field", name: "title" });
		if (typeof key !== "string") throw Error("Missing reference.");
		await expect(guest.call({ op: "change", key, input: { method: "publish", input: "forged" } })).rejects.toThrow();
		await expect(guest.call({ op: "invoke", key, method: "publish", input: "forged" })).rejects.toThrow();
		await expect(guest.call({ op: "read", key })).resolves.toEqual(expect.objectContaining({ value: "one" }));
		expect(JSON.stringify(frames)).not.toContain("private");
	} finally {
		guest.close();
		await host.close();
	}
});
it("ends event streams and cached private projections as soon as the grant is revoked", async () => {
	const { host, grants, listeners, events, connect } = fixture();
	const client = new ObjectClient();
	const values: string[] = [];
	client.connect(connect("writer"));
	const view = client.view(board, "a");
	const field = client.field(board, "a", "draft");
	const clean = [
		view.subscribe(() => {}),
		field.subscribe(() => {}),
		client.on(board, "a", "note", (event) => values.push(event)),
	];
	try {
		await expect.poll(() => events.size).toBe(1);
		for (const emit of events) emit("hello");
		await expect.poll(() => values).toEqual(["hello"]);
		expect(field.getSnapshot()).toEqual({ status: "ready", value: "private" });
		await expect(view.call("publish", "ready")).resolves.toBe("ready");
		grants.get("writer")?.delete("draft");
		for (const listener of listeners.get("writer") ?? []) listener();
		for (const emit of events) emit("later");
		await expect.poll(() => events.size).toBe(0);
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		expect(field.getSnapshot()).toEqual({ status: "unavailable" });
		client.connect(connect("guest"));
		await expect.poll(() => view.getSnapshot()).toEqual({ status: "ready", value: { title: "one" } });
		expect(field.getSnapshot()).toEqual({ status: "unavailable" });
		expect(values).toEqual(["hello"]);
	} finally {
		for (const stop of clean) stop();
		client.close();
		await host.close();
	}
	expect(listeners.get("writer")?.size).toBe(0);
});
it("fails closed for unknown grants, ambiguous groups and required or defaulted restricted fields", () => {
	const deep = Array.from({ length: 33 }).reduce<unknown>((nested) => ({ all: [nested] }), "owner");
	const required = {
		// @ts-expect-error Projecting away a required property cannot produce a valid view.
		view: { title: "owner" },
	} satisfies ObjectRules<typeof board>;
	for (const permissions of [
		required,
		{ view: { absent: "owner" } },
		{ fields: { title: "" } },
		{ fields: { title: deep } },
		{ methods: { publish: { rules: ["post"] } } },
		{ fields: { absent: "owner" } },
		{ methods: { publish: { any: ["a"], all: ["b"] } } },
	])
		expect(() =>
			Reflect.apply(provideObject, undefined, [
				board,
				{
					allow: () => true,
					permissions: { grants: () => [], ...permissions },
					open() {
						throw Error();
					},
				},
			]),
		).toThrow();
	const header = defineObject({ name: "version", key: Type.String(), version: 1, view: Type.String(), methods: {} });
	expect(() =>
		provideObject(header, {
			allow: () => true,
			// @ts-expect-error A contract with no events cannot have an event rule.
			permissions: { grants: () => [], events: { missing: true } },
			open: () => ({ read: () => "active", methods: {} }),
		}),
	).toThrow(/member/);
	expect(() =>
		provideObject(
			{ ...board, view: Type.Object({ draft: Type.Optional(Type.String({ default: "private" })) }) },
			{
				allow: () => true,
				permissions: { grants: () => [], view: { draft: "owner" } },
				open() {
					throw Error();
				},
			},
		),
	).toThrow();
});

it("keeps private fields and provider failures out of guest refreshes and reconnects", async () => {
	const { host, connect, read, frames } = fixture();
	const client = new ObjectClient();
	const view = client.view(board, "a");
	client.connect(connect("guest"));
	const off = view.subscribe(() => {});
	try {
		await view.refresh();
		expect(view.getSnapshot()).toEqual({ status: "ready", value: { title: "one" } });
		read.mockReturnValue({ title: "two", draft: "private revision" });
		host.invalidate(board, "a");
		await expect.poll(() => view.getSnapshot()).toEqual({ status: "ready", value: { title: "two" } });
		read.mockImplementationOnce(() => {
			throw Error("private error");
		});
		await view.refresh();
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		client.connect(connect("guest"));
		await view.refresh();
		expect(view.getSnapshot()).toEqual({ status: "ready", value: { title: "two" } });
		expect(JSON.stringify(frames)).not.toMatch(/private|draft/);
	} finally {
		off();
		client.close();
		await host.close();
	}
});

it("omits denied properties without executing a private getter", async () => {
	const readDraft = vi.fn(() => {
		throw Error("private");
	});
	const service = provideObject(board, {
		allow: () => true,
		permissions: { grants: () => [], view: { draft: "owner" } },
		open: () => ({
			read: () => ({
				title: "public",
				get draft() {
					return readDraft();
				},
			}),
			methods: { publish: (text) => text },
		}),
	});
	const host = new ObjectHost([service]);
	try {
		const ref = await openObject(host.connect("guest"), board, "one");
		expect(ref.getSnapshot()).toEqual({ status: "ready", value: { title: "public" } });
		expect(readDraft).not.toHaveBeenCalled();
	} finally {
		await host.close();
	}
});

it("preserves an event subscription when a compatible replacement finishes opening first", async () => {
	const started = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const active = new Set<(text: string) => void>();
	const service = (slow: boolean) =>
		provideObject(board, {
			allow: () => true,
			open: () => ({
				read: () => ({ title: "ok" }),
				methods: { publish: (text) => text },
				events: {
					async note(emit) {
						if (slow) {
							started.resolve();
							await resume.promise;
						}
						active.add(emit);
						return () => active.delete(emit);
					},
				},
			}),
		});
	const host = new ObjectHost([service(true)]);
	const client = new ObjectClient();
	client.connect(host.connect(null));
	const values: string[] = [];
	const states: string[] = [];
	const off = client.on(
		board,
		"a",
		"note",
		(value) => values.push(value),
		(state) => states.push(state),
	);
	try {
		await started.promise;
		const replaced = host.replace([service(false)]);
		await expect.poll(() => active.size).toBe(1);
		resume.resolve();
		await replaced;
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(states.at(-1)).toBe("ready");
		for (const emit of active) emit("current");
		await expect.poll(() => values).toEqual(["current"]);
	} finally {
		resume.resolve();
		off();
		client.close();
		await host.close();
	}
	expect(active.size).toBe(0);
});

it("arms exactly one listener when a service reloads during synchronous event setup", async () => {
	const subscribed = vi.fn();
	const detached = vi.fn();
	const current = provideObject(board, {
		allow: () => true,
		open: () => ({
			read: () => ({ title: "ok" }),
			methods: { publish: (value) => value },
			events: {
				note() {
					subscribed();
					return detached;
				},
			},
		}),
	});
	const host = new ObjectHost<unknown>([]);
	await host.replace([
		{
			...current,
			bind(...args) {
				return {
					...current.bind(...args),
					async listen() {
						await host.replace([current]);
						return () => {};
					},
				};
			},
		},
	]);
	const link = host.connect(null);
	try {
		const key = await link.call({
			op: "observe",
			type: board.name,
			version: 1,
			key: "one",
			member: { kind: "event", name: "note" },
		});
		if (typeof key !== "string") throw Error("No event handle");
		await expect(link.call({ op: "listen", key })).resolves.toBeNull();
		expect(subscribed).toHaveBeenCalledOnce();
		await link.call({ op: "release", key });
		expect(detached).toHaveBeenCalledOnce();
	} finally {
		await host.close();
	}
});

it("checks host kinds and member names before mounting a provider", () => {
	expect(() => defineObject({ ...board, host: "worker name" })).toThrow(/host/);
	for (const name of ["", "toString", "draft summary"])
		expect(() => defineObject({ ...board, events: { [name]: board.events.note } })).toThrow(/member/);
});
it("treats invalid grants as a failed read and recovers on the next one", async () => {
	const grants = [""];
	const bound = provideObject(board, {
		allow: () => true,
		permissions: { grants: () => grants },
		open: () => ({ read: () => ({ title: "visible" }), methods: { publish: (value) => value } }),
	}).bind(null, "item", () => {});
	const signal = new AbortController().signal;
	try {
		await expect(bound.read(signal)).rejects.toThrow(/grant/);
		grants[0] = "d".repeat(129);
		await expect(bound.read(signal)).rejects.toThrow(/grant/);
		grants[0] = "writer";
		await expect(bound.read(signal)).resolves.toEqual({ title: "visible" });
	} finally {
		await bound.close();
	}
});

it.each(["provider", "binding"])(
	"revokes an event lease when the %s cannot supply its declared stream",
	async (missing) => {
		const close = vi.fn(),
			released = vi.fn();
		const service = provideObject(board, {
			allow: () => true,
			open: () => ({ read: () => ({ title: "local" }), methods: { publish: (name) => name }, close }),
		});
		const host = new ObjectHost([
			{
				...service,
				bind(...args) {
					const bound = service.bind(...args);
					if (missing === "binding") delete bound.listen;
					return {
						...bound,
						async close() {
							await bound.close();
							released();
						},
					};
				},
			},
		]);
		const link = host.connect(null);
		try {
			const key = await link.call({
				op: "observe",
				type: board.name,
				version: 1,
				key: "local",
				member: { kind: "event", name: "note" },
			});
			if (typeof key !== "string") throw Error("Missing event lease");
			await expect(link.call({ op: "listen", key })).rejects.toThrow();
			await expect.poll(() => released.mock.calls.length).toBe(1);
			expect(close).toHaveBeenCalledTimes(missing === "provider" ? 1 : 0);
			await expect(link.call({ op: "listen", key })).rejects.toThrow();
			const view = await openObject(link, board, "local");
			await expect(view.call("publish", "ok")).resolves.toBe("ok");
		} finally {
			await host.close();
		}
		expect(close).toHaveBeenCalledTimes(missing === "provider" ? 2 : 1);
		expect(released).toHaveBeenCalledTimes(2);
	},
);

it("keeps the aggregate readable if an implementation omits optional member handlers", async () => {
	const signal = new AbortController().signal;
	const bound = provideObject(board, {
		allow: () => true,
		open: () => ({ read: () => ({ title: "Partial" }), methods: { publish: (value) => value } }),
	}).bind("owner", "a", vi.fn());
	try {
		for (const member of [
			{ kind: "field", name: "title" },
			{ kind: "keyed", name: "card", key: 1 },
			{ kind: "query", name: "page", input: { limit: 1 } },
			{ kind: "event", name: "note" },
		] as const) {
			await expect(bound.readMember?.(member, signal)).rejects.toThrow("Object unavailable");
			await expect(bound.listen?.(member, vi.fn(), signal)).rejects.toThrow("Object unavailable");
		}
		expect(await bound.read(signal)).toEqual({ title: "Partial" });
	} finally {
		await bound.close();
	}
});

it("releases a custom event source that finishes opening after cancellation", async () => {
	const started = Promise.withResolvers<(value: unknown) => void>();
	const finish = Promise.withResolvers<() => void>();
	const detached = vi.fn();
	const notice = vi.fn();
	const host = new ObjectHost([
		{
			contract: board,
			canRead: async () => true,
			canMember: async () => true,
			bind: () => ({
				read: async () => ({ title: "active" }),
				change: async () => null,
				async close() {},
				listen(_member, send) {
					started.resolve(send);
					return finish.promise;
				},
			}),
		},
	]);
	const link = host.connect(null);
	link.subscribe(notice);
	try {
		const key = await link.call({
			op: "observe",
			type: board.name,
			version: 1,
			key: "one",
			member: { kind: "event", name: "note" },
		});
		if (typeof key !== "string") throw Error("No event handle");
		const cancel = new AbortController();
		const listening = link.call({ op: "listen", key }, cancel.signal);
		const send = await started.promise;
		cancel.abort();
		await expect(listening).rejects.toThrow("Object unavailable");
		send("after abort");
		finish.resolve(detached);
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(notice.mock.calls).toEqual([[{ kind: "revoked", key }]]);
	} finally {
		finish.resolve(detached);
		await host.close();
	}
	expect(detached).toHaveBeenCalledOnce();
});

it.each(["release", "failure", "unload"])("settles an in-flight member check independently on %s", async (outcome) => {
	const checking = Promise.withResolvers<AbortSignal>();
	const grant = Promise.withResolvers<boolean>();
	const title = { kind: "field", name: "title" } as const;
	const service = {
		contract: board,
		canRead: async () => true,
		canMember: async (_who: unknown, _raw: unknown, _member: ObjectMember, signal: AbortSignal) => {
			if (!active) return true;
			checking.resolve(signal);
			return grant.promise;
		},
		bind: () => ({
			read: async () => ({ title: "current" }),
			readMember: async () => "current",
			change: async () => null,
			async close() {},
		}),
	};
	let active = false;
	const onError = vi.fn();
	const host = new ObjectHost([service], { onError });
	const link = host.connect(null);
	try {
		const request = { type: board.name, version: 1, key: "one" };
		const child = await link.call({ op: "observe", ...request, member: title });
		const owner = await link.call({ op: "open", ...request });
		if (typeof child !== "string" || typeof owner !== "string") throw new Error("Missing object handle");
		const notices: unknown[] = [];
		link.subscribe((notice) => notices.push(notice));
		active = true;
		host.invalidate(board, "one");
		const signal = await checking.promise;
		const revokeChild = { kind: "revoked", key: child };
		const changed = { kind: "changed", key: owner };
		if (outcome === "unload") {
			await host.replace([]);
			expect(signal.aborted).toBe(true);
			expect(notices).toEqual([revokeChild, { kind: "revoked", key: owner }]);
			expect(onError).not.toHaveBeenCalled();
			return;
		}
		if (outcome === "release") {
			await link.call({ op: "release", key: child });
			expect(signal.aborted).toBe(true);
			await expect.poll(() => notices).toEqual([changed]);
			expect(onError).not.toHaveBeenCalled();
		} else {
			const error = new Error("Permission service unavailable");
			grant.reject(error);
			await expect.poll(() => notices).toEqual([revokeChild, changed]);
			expect(onError).toHaveBeenCalledExactlyOnceWith(error);
		}
		await expect(link.call({ op: "read", key: owner })).resolves.toMatchObject({ value: { title: "current" } });
	} finally {
		grant.resolve(false);
		await host.close();
	}
});

it("allows a view-only service to serve the aggregate without opening member handles", async () => {
	const bind = vi.fn(() => ({ read: async () => ({ title: "local" }), change: async () => null, async close() {} }));
	const host = new ObjectHost([{ contract: board, canRead: async () => true, bind }]);
	const link = host.connect(null);
	const target = { op: "observe", type: board.name, version: board.version, key: "page" } as const;
	try {
		await expect(Reflect.apply(link.call, link, [target])).rejects.toThrow("Object unavailable");
		await expect(link.call({ ...target, member: { kind: "field", name: "title" } })).rejects.toThrow(
			"Object unavailable",
		);
		expect(bind).not.toHaveBeenCalled();
		expect((await openObject(link, board, target.key)).getSnapshot()).toEqual({
			status: "ready",
			value: { title: "local" },
		});
	} finally {
		await host.close();
	}
});

it("detaches an active event and drops queued delivery when its provider closes", async () => {
	const { service, events, host } = fixture();
	const bound = service.bind("writer", "item", vi.fn());
	const receive = vi.fn();
	const signal = new AbortController().signal;
	try {
		const stop = await bound.listen?.({ kind: "event", name: "note" }, receive, signal);
		expect(events.size).toBe(1);
		for (const emit of events) emit("queued");
		await bound.close();
		expect(signal.aborted).toBe(false);
		expect(events.size).toBe(0);
		stop?.();
		expect(receive).not.toHaveBeenCalled();
	} finally {
		await bound.close();
		await host.close();
	}
});
