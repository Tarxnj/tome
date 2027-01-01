import { fetchObject } from "@tome/kit/http/fetch";
import { openHttpObject } from "@tome/kit/objects";
import { readSchema } from "@tome/kit/schema";
import { Type } from "typebox";
import { it, expect, vi } from "vitest";
import {
	defineObject,
	acceptObjectVersion,
	provideObject,
	openObject,
	ObjectHost,
	ObjectClient,
	type ObjectService,
	type ObjectAdapter,
	ObjectUnavailable,
} from "@tome/kit/objects";

const older = defineObject({
	name: "book",
	version: 1,
	key: Type.String(),
	view: Type.String(),
	methods: { rename: { input: Type.String(), result: Type.String() } },
	keyed: { chapter: { key: Type.Integer(), value: Type.String() } },
	events: { change: { value: Type.String() } },
});
const latest = defineObject({
	name: "book",
	version: 2,
	key: Type.Object({ id: Type.String() }),
	view: Type.Object({ name: Type.String() }),
	methods: {
		set: {
			input: Type.Object({ title: Type.String({ minLength: 1 }) }),
			result: Type.Object({ name: Type.String() }),
		},
	},
	queries: {
		section: { input: Type.Object({ section: Type.Integer() }), value: Type.Object({ name: Type.String() }) },
	},
	events: { saved: { value: Type.Object({ name: Type.String() }) } },
});
function fixture() {
	const items = new Map([["first", "a"]]);
	const watchers = new Set<(item: { name: string }) => void>();
	const service = provideObject<typeof latest, string>(latest, {
		allow: ({ principal, action, member }) => principal === "owner" || (action === "read" && !member),
		open: ({ key: { id } }) => ({
			read: () => ({ name: items.get(id) ?? "missing" }),
			methods: {
				set({ title }) {
					items.set(id, title);
					for (const changed of watchers) changed({ name: title });
					return { name: title };
				},
			},
			queries: { section: ({ section }) => ({ name: `${items.get(id)}-${section}` }) },
			events: {
				saved(emit) {
					watchers.add(emit);
					return () => watchers.delete(emit);
				},
			},
		}),
	});
	return { items, watchers, service, adapted: withOlder(service) };
}
function withOlder(service: ObjectService<string, typeof latest>) {
	return acceptObjectVersion(service, older, {
		key: (id) => ({ id }),
		view: (state) => state.name,
		methods: {
			rename(title) {
				return { method: "set", input: { title }, result: (state) => state.name };
			},
		},
		member: (member) => ({
			target:
				member.kind === "keyed"
					? { kind: "query", name: "section", input: { section: member.key } }
					: { kind: "event", name: "saved" },
			value: (state) => readSchema(latest.view, state).name,
		}),
	});
}

it("serves earlier HTTP clients through the current key, authorization and method contracts", async () => {
	const { items, adapted } = fixture();
	const route = fetchObject(adapted, { limit: 512 });
	const get = (path: string, init?: RequestInit, role = "owner") =>
		route(new Request(`https://app.test${path}`, init), role, { id: "first" }, role);
	const paths: string[] = [];
	const request = (role: string) => async (path: string, init?: RequestInit) => {
		paths.push(path);
		return (await get(path, init, role)).json();
	};
	const before = openHttpObject(older, request("owner"), "/book?folder=one");
	const now = openHttpObject(latest, request("owner"), "/book");
	const viewer = openHttpObject(older, request("viewer"), "/book");
	const stop = before.subscribe(() => {});
	const close = now.subscribe(() => {});
	try {
		await before.refresh();
		expect(before.getSnapshot()).toEqual({ status: "ready", value: "a" });
		expect(await before.call("rename", "Revised")).toBe("Revised");
		await now.refresh();
		expect(now.getSnapshot()).toEqual({ status: "ready", value: { name: "Revised" } });
		expect(paths[0]).toContain("folder=one&objectVersion=1");
		expect(paths).toContain("/book?folder=one&objectVersion=1");
		await expect(viewer.call("rename", "Changed")).rejects.toThrow();
		for (const version of ["0", "01", "1&objectVersion=2", "bad", ""])
			await expect(get(`/book?objectVersion=${version}`)).rejects.toMatchObject({ status: 400 });
		await expect(get("/book?objectVersion=3", { method: "POST", body: "{}" })).rejects.toMatchObject({ status: 409 });
		expect(items.get("first")).toBe("Revised");
		expect(await (await get("/book")).json()).toEqual({ name: "Revised" });
		const compatible = fetchObject(adapted, { limit: 64, defaultVersion: 1 });
		expect(
			await (await compatible(new Request("https://app.test/book"), "owner", { id: "first" }, "owner")).json(),
		).toBe("Revised");
		expect(() => fetchObject(adapted, { limit: 64, defaultVersion: 8 })).toThrow(/version/);
	} finally {
		close();
		stop();
	}
});

it("pins HTTP projections at registration and rejects conflicting version declarations", async () => {
	const { service, adapted } = fixture();
	const legacy = adapted.versions?.[0];
	if (!legacy?.adaptBinding) throw new Error("Missing previous version");
	const project = legacy.adaptBinding;
	const selected = { ...legacy, adaptBinding: project };
	const handler = fetchObject({ ...service, versions: [selected] }, { limit: 64 });
	selected.adaptBinding = () => {
		throw new Error("Replaced mapping");
	};
	const response = await handler(
		new Request("https://app.test/book?objectVersion=1"),
		"owner",
		{ id: "first" },
		"owner",
	);
	expect(await response.json()).toBe("a");
	expect(() => fetchObject({ ...service, versions: [legacy, legacy] }, { limit: 64 })).toThrow(/version/);
	expect(() => fetchObject({ ...service, versions: [service] }, { limit: 64 })).toThrow(/version/);
	const { adaptBinding: _, ...socketOnly } = legacy;
	const current = fetchObject({ ...service, versions: [socketOnly] }, { limit: 64 });
	await expect(
		current(new Request("https://app.test/book?objectVersion=1"), "owner", { id: "first" }, "owner"),
	).rejects.toMatchObject({ status: 409 });
});

it("keeps a read-only backend usable for older clients without granting unsupported fields or events", async () => {
	let wake = () => {};
	let title = "old";
	const minimal = withOlder({
		contract: latest,
		canRead: async () => true,
		bind(_who, _key, invalidate) {
			wake = () => invalidate({ kind: "query", name: "section", input: { section: 2 } });
			return {
				read: async () => ({ name: title }),
				change: async () => {
					throw new ObjectUnavailable();
				},
				close: async () => {},
			};
		},
	});
	const legacy = minimal.versions?.[0];
	if (!legacy) throw Error("Missing version 1");
	const changed = vi.fn();
	const view = legacy.bind("owner", "first", changed);
	const signal = new AbortController().signal;
	const chapter = { kind: "keyed" as const, name: "chapter", key: 2 };
	try {
		expect(legacy.identify?.("first")).toEqual(fixture().service.identify?.({ id: "first" }));
		expect(await legacy.canMember?.("owner", "first", chapter, signal)).toBe(false);
		await expect(view.read(signal)).resolves.toBe("old");
		title = "published";
		wake();
		expect(changed).toHaveBeenCalledWith();
		await expect(view.read(signal)).resolves.toBe("published");
		await expect(view.readMember?.(chapter, signal)).rejects.toThrow(ObjectUnavailable);
		await expect(view.listen?.({ kind: "event", name: "change" }, vi.fn(), signal)).rejects.toThrow(
			ObjectUnavailable,
		);
	} finally {
		await view.close();
	}
});
it("adapts live older clients in both directions and rejects unknown versions without disturbing the service", async () => {
	const { items, adapted, service, watchers } = fixture();
	const host = new ObjectHost([adapted]);
	const legacy = host.connect("owner");
	const previous = await openObject(legacy, older, "first");
	const current = await openObject(host.connect("owner"), latest, { id: "first" });
	const client = new ObjectClient();
	client.connect(legacy);
	const chapter = client.keyed(older, "first", "chapter", 2);
	const received: string[] = [];
	const stops = [chapter.subscribe(() => {}), client.on(older, "first", "change", (v) => received.push(v))];
	try {
		await expect.poll(() => chapter.getSnapshot()).toEqual({ status: "ready", value: "a-2" });
		await expect.poll(() => watchers.size).toBe(1);
		expect(host.presence(latest, { id: "first" }, String).getSnapshot()).toHaveLength(2);
		await expect(previous.call("rename", "x")).resolves.toBe("x");
		await expect.poll(() => current.getSnapshot()).toMatchObject({ value: { name: "x" } });
		await current.call("set", { title: "new" });
		await expect.poll(() => previous.getSnapshot()).toMatchObject({ value: "new" });
		await expect.poll(() => chapter.getSnapshot()).toMatchObject({ value: "new-2" });
		expect(received).toEqual(["x", "new"]);
		const guest = host.connect("guest");
		const oldGuest = await openObject(guest, older, "first");
		await expect(oldGuest.call("rename", "blocked")).rejects.toThrow();
		await expect(previous.call("rename", "")).rejects.toThrow();
		await expect(
			guest.call({
				op: "observe",
				type: "book",
				key: "first",
				version: 1,
				member: { kind: "event", name: "change" },
			}),
		).rejects.toThrow();
		await expect(openObject(legacy, { ...older, version: 3 }, "first")).rejects.toThrow();
		expect(items.get("first")).toBe("new");
		await host.replace([service]);
		expect(previous.getSnapshot().status).toBe("unavailable");
		expect(current.getSnapshot().status).toBe("ready");
		expect(watchers.size).toBe(0);
	} finally {
		for (const stop of stops) stop();
		await host.close();
	}
});
it("rejects jumps across service names, duplicate mappings and a mapping to the current version", () => {
	const { adapted, service } = fixture();
	for (const [root, contract] of [
		[service, { ...older, name: "other" }],
		[service, { ...older, version: 2 }],
		[adapted, older],
	] as const)
		expect(() =>
			acceptObjectVersion(root, contract, {
				key: (id) => ({ id }),
				view: (s) => s.name,
				methods: { rename: (title) => ({ method: "set", input: { title }, result: (s) => s.name }) },
			}),
		).toThrow();
});

it("retires a rejected legacy key without leaving other connections on the previous service", async () => {
	const original = fixture();
	const next = fixture();
	next.items.set("first", "updated");
	const problem = Error("retired key");
	const errors: unknown[] = [];
	const host = new ObjectHost([original.adapted], { onError: (error) => errors.push(error) });
	try {
		const old = await openObject(host.connect("owner"), older, "removed");
		const live = await openObject(host.connect("owner"), latest, { id: "first" });
		const replacement = acceptObjectVersion(next.service, older, {
			key: (id) => {
				if (id === "removed") throw problem;
				return { id };
			},
			view: (v) => v.name,
			methods: { rename: (title) => ({ method: "set", input: { title }, result: (v) => v.name }) },
		});
		await host.replace([replacement]);
		expect(errors).toEqual([problem]);
		expect(old.getSnapshot()).toEqual({ status: "unavailable" });
		await expect(old.call("rename", "stale")).rejects.toThrow();
		await live.refresh();
		expect(live.getSnapshot()).toMatchObject({ value: { name: "updated" } });
		await live.call("set", { title: "current" });
		expect(next.items.get("first")).toBe("current");
		expect(original.items.get("first")).toBe("a");
	} finally {
		await host.close();
	}
});

it("aborts a provider that is still opening for an older client on shutdown", async () => {
	const opening = Promise.withResolvers<AbortSignal>();
	const unblock = Promise.withResolvers<void>();
	const service = provideObject(latest, {
		allow: () => true,
		async open({ signal }) {
			opening.resolve(signal);
			signal.addEventListener("abort", () => unblock.resolve(), { once: true });
			await unblock.promise;
			signal.throwIfAborted();
			return { read: () => ({ name: "active" }), methods: { set: ({ title }) => ({ name: title }) } };
		},
	});
	const adapted = acceptObjectVersion(service, older, {
		key: (id) => ({ id }),
		view: (v) => v.name,
		methods: { rename: (title) => ({ method: "set", input: { title }, result: (v) => v.name }) },
	});
	const host = new ObjectHost([adapted]);
	const pending = expect(openObject(host.connect(null), older, "first")).rejects.toThrow();
	const signal = await opening.promise;
	const closing = host.close();
	try {
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(signal.aborted).toBe(true);
	} finally {
		unblock.resolve();
		await closing;
		await pending;
	}
});

it("requires all old methods to be mapped before serving the adapter", () => {
	const { service } = fixture();
	expect(() =>
		acceptObjectVersion(service, older, {
			key: (id) => ({ id }),
			view: (row) => row.name,
			// @ts-expect-error An earlier contract needs a mapping for rename.
			methods: {},
		}),
	).toThrow(/mapping for rename/);
});

it("keeps a serving version on its registered mapping until the host replaces it", async () => {
	const { service, items } = fixture();
	const release = (label: string): ObjectAdapter<typeof latest, typeof older> => ({
		key: (id) => ({ id }),
		view: (state) => state.name,
		methods: {
			rename: (title) => ({ method: "set", input: { title: label + title }, result: (state) => state.name }),
		},
	});
	const adapter = release("one.");
	const host = new ObjectHost([acceptObjectVersion(service, older, adapter)]);
	try {
		const old = await openObject(host.connect("owner"), older, "first");
		Object.assign(adapter.methods, release("two.").methods);
		await expect(old.call("rename", "before")).resolves.toBe("one.before");
		await host.replace([acceptObjectVersion(service, older, adapter)]);
		await expect(old.call("rename", "after")).resolves.toBe("two.after");
		expect(items.get("first")).toBe("two.after");
	} finally {
		await host.close();
	}
});
