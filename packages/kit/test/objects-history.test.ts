import { Type } from "typebox";
import { expect, expectTypeOf, it } from "vitest";
import {
	defineObject,
	objectHistory,
	ObjectClient,
	ObjectHost,
	openObject,
	provideObject,
	type ObjectUpgrade,
} from "@tome/kit/objects";
import { readSchema } from "@tome/kit/schema";
import { objectLink, socketLink } from "./fixtures/object-link.ts";

const text = Type.String();
const label = { value: text };
const previous = defineObject({
	name: "item",
	version: 1,
	key: text,
	view: Type.Object({ title: text, locked: Type.Boolean() }, { additionalProperties: false }),
	methods: { rename: { input: text, result: text } },
	fields: { heading: label },
	keyed: { line: { key: Type.Integer(), value: text } },
	queries: { matches: { input: text, value: Type.Boolean() } },
	events: { edited: label },
});
const current = defineObject({
	name: "item",
	version: 2,
	key: text,
	view: Type.Object({ name: text, locked: Type.Boolean(), revision: Type.Integer() }),
	methods: { save: previous.methods.rename, count: { input: Type.Null(), result: Type.Integer() } },
	fields: { name: label },
	keyed: { row: previous.keyed.line },
	queries: { contains: previous.queries.matches },
	events: { saved: label },
});
const aliases = {
	view: { title: "name" },
	methods: { rename: "save" },
	fields: { heading: "name" },
	keyed: { line: "row" },
	queries: { matches: "contains" },
	events: { edited: "saved" },
} as const;

function service() {
	let name = "untitled";
	let revisions = 0;
	const listeners = new Set<(value: string) => void>();
	return provideObject<typeof current, string>(current, {
		allow: ({ principal, action }) => principal === "owner" || action === "read",
		open: () => ({
			read: () => ({ name, locked: false, revision: revisions }),
			methods: {
				save(value) {
					name = value;
					revisions++;
					for (const emit of listeners) emit(name);
					return name;
				},
				count: () => revisions,
			},
			fields: { name: () => name },
			keyed: { row: (index) => name + index },
			queries: { contains: (term) => name.includes(term) },
			events: {
				saved(emit) {
					listeners.add(emit);
					return () => listeners.delete(emit);
				},
			},
		}),
	});
}

it("records additions and renames and derives both directions of the old contract over WebSocket", async () => {
	type Rename = NonNullable<ObjectUpgrade<typeof previous, typeof current>["rename"]>;
	expectTypeOf<NonNullable<Rename["methods"]>>().toEqualTypeOf<{ rename?: "save" | "count" }>();
	expectTypeOf<NonNullable<Rename["fields"]>>().toEqualTypeOf<{ heading?: "name" }>();
	const original = objectHistory(previous);
	const review = original.review(current, { rename: aliases });
	expect(review.required).toEqual([]);
	const history = original.next(current, { rename: aliases });
	expect(history.revisions).toEqual([review.revision]);
	expect(original.revisions).toEqual([]);
	expect(history.revisions).toHaveLength(1);
	expect(history.revisions[0]).toMatchObject({ from: 1, to: 2 });
	expect(history.revisions[0]?.changes).toEqual(
		expect.arrayContaining([
			{ kind: "add", group: "methods", name: "count" },
			{ kind: "add", group: "view", name: "revision" },
			{ kind: "rename", group: "view", from: "title", to: "name" },
			{ kind: "rename", group: "methods", from: "rename", to: "save" },
		]),
	);
	expect(Object.isFrozen(history.revisions[0]?.changes)).toBe(true);
	const host = new ObjectHost([history.serve(service())]);
	const socket = await socketLink(host, "owner");
	const owner = new ObjectClient();
	owner.connect(socket.link);
	const view = owner.view(previous, "one");
	const field = owner.field(previous, "one", "heading");
	const line = owner.keyed(previous, "one", "line", 3);
	const query = owner.query(previous, "one", "matches", "hello");
	const values: string[] = [];
	const status: string[] = [];
	const off = [view, field, line, query].map((source) => source.subscribe(() => {}));
	off.push(
		owner.on(
			previous,
			"one",
			"edited",
			(item) => values.push(item),
			(state) => status.push(state),
		),
	);
	try {
		await Promise.all([view.refresh(), field.refresh(), line.refresh(), query.refresh()]);
		await expect.poll(() => status.at(-1)).toBe("ready");
		const other = await openObject(objectLink(host, "owner"), current, "one");
		const guest = await openObject(objectLink(host, "visitor"), previous, "one");
		await expect(guest.call("rename", "denied")).rejects.toThrow();
		await expect(view.call("rename", "hello")).resolves.toBe("hello");
		await expect.poll(() => other.getSnapshot()).toMatchObject({ value: { name: "hello", revision: 1 } });
		await expect.poll(() => query.getSnapshot()).toMatchObject({ value: true });
		await other.call("save", "next");
		await expect.poll(() => view.getSnapshot()).toEqual({ status: "ready", value: { title: "next", locked: false } });
		await expect.poll(() => line.getSnapshot()).toMatchObject({ value: "next3" });
		await expect.poll(() => field.getSnapshot()).toMatchObject({ value: "next" });
		await expect.poll(() => values).toEqual(["hello", "next"]);
		await expect(other.call("count", null)).resolves.toBe(2);
	} finally {
		for (const stop of off) stop();
		owner.close();
		await socket.close();
		await host.close();
	}
});

it("requires explicit conversions for incompatible edits and composes them with earlier renames", async () => {
	const result = Type.Object({ label: text });
	const latest = defineObject({
		...current,
		version: 3,
		key: Type.Object({ id: text }),
		view: text,
		methods: { ...current.methods, save: { input: result, result } },
		fields: { name: { value: result } },
	});
	const history = objectHistory(previous).next(current, { rename: aliases });
	const review = history.review(latest);
	expect(review.required).toEqual([
		{ group: "key" },
		{ group: "view" },
		{ group: "methods", name: "save" },
		{ group: "fields", name: "name" },
	]);
	expect(Object.isFrozen(review.required)).toBe(true);
	expect(history.revisions).toHaveLength(1);
	expect(history.review(latest, { key: (id) => ({ id }), member: () => undefined }).required).toEqual([
		{ group: "view" },
		{ group: "methods", name: "save" },
	]);
	expect(() => history.next(latest)).toThrow(/key.*view.*methods\.save.*fields\.name/);
	const all = history.next(latest, {
		key: (id) => ({ id }),
		view: (name) => ({ name, locked: false, revision: 0 }),
		methods: { save: (name) => ({ method: "save", input: { label: name }, result: (value) => value.label }) },
		member: () => ({ target: { kind: "field", name: "name" }, value: (state) => readSchema(result, state).label }),
	});
	expect(all.revisions.map((step) => step.to)).toEqual([2, 3]);
	expect(all.revisions[1]?.changes).toContainEqual({ kind: "change", group: "methods", name: "save" });
	let name = "untitled";
	const host = new ObjectHost([
		all.serve(
			provideObject(latest, {
				allow: ({ key }) => key.id === "one",
				open: () => ({
					read: () => name,
					methods: {
						save(input) {
							name = input.label;
							return input;
						},
						count: () => 0,
					},
					fields: { name: () => ({ label: name }) },
					queries: { contains: (term) => name.includes(term) },
					keyed: { row: (index) => name + index },
					events: { saved: () => () => {} },
				}),
			}),
		),
	]);
	const client = new ObjectClient();
	const link = objectLink(host, "owner");
	client.connect(link);
	const title = client.field(previous, "one", "heading");
	const stop = title.subscribe(() => {});
	try {
		await title.refresh();
		const old = await openObject(link, previous, "one");
		await expect(old.call("rename", "changed")).resolves.toBe("changed");
		expect(old.getSnapshot()).toEqual({ status: "ready", value: { title: "changed", locked: false } });
		await expect.poll(() => title.getSnapshot()).toMatchObject({ value: "changed" });
		await expect(openObject(link, previous, "two")).rejects.toThrow();
	} finally {
		stop();
		client.close();
		await host.close();
	}
});

it("rejects ambiguous names, incompatible schemas and the wrong service before any client opens", () => {
	const both = defineObject({ ...previous, fields: { first: label, second: label } });
	expect(() =>
		objectHistory(both).next(
			{ ...both, version: 2, fields: { merged: label } },
			{ rename: { fields: { first: "merged", second: "merged" } } },
		),
	).toThrow(/Ambiguous/);
	const revisions = objectHistory(previous);
	expect(() => revisions.next(previous)).toThrow(/version/);
	expect(() => revisions.next({ ...current, name: "other" }, { rename: aliases })).toThrow(/name/);
	expect(() => revisions.next(current, { rename: { ...aliases, view: { title: "locked" } } })).toThrow(/view/);
	expect(() =>
		revisions.next(
			{ ...current, view: Type.Object({ name: Type.Optional(text), locked: Type.Boolean() }) },
			{ rename: aliases },
		),
	).toThrow(/view/);
	expect(() =>
		revisions.next(
			{ ...current, methods: { ...current.methods, save: { input: Type.Integer(), result: text } } },
			{ rename: aliases },
		),
	).toThrow(/methods/);
	expect(() => revisions.next({ ...current, events: {} }, { rename: { ...aliases, events: {} } })).toThrow(/events/);
	const history = revisions.next(current, { rename: aliases });
	const incompatible = service();
	expect(() =>
		history.serve({ ...incompatible, contract: { ...current, key: Type.String({ minLength: 1 }) } }),
	).toThrow(/contract/);
	expect(() => history.serve(history.serve(service()))).toThrow(/version/);
});

it("asks for a view conversion when projecting new fields could break older object constraints", async () => {
	const properties = { title: Type.Optional(text) };
	const original = defineObject({
		name: "card",
		key: text,
		version: 1,
		methods: {},
		view: Type.Object(properties, { minProperties: 1 }),
	});
	const expanded = defineObject({
		...original,
		version: 2,
		view: Type.Object({ ...properties, other: Type.Optional(text) }, { minProperties: 1 }),
	});
	const books = objectHistory(original);
	expect(books.review(expanded).required).toEqual([{ group: "view" }]);
	expect(() => books.next(expanded)).toThrow(/view/);
	const convert = {
		view: ({ title, other }: { title?: string; other?: string }) => ({ title: title ?? other ?? "" }),
	};
	expect(books.review(expanded, convert).required).toEqual([]);
	const cards = provideObject<typeof expanded, string>(expanded, {
		allow: () => true,
		open: () => ({ read: () => ({ other: "Weekend" }), methods: {} }),
	});
	const host = new ObjectHost([books.next(expanded, convert).serve(cards)]);
	const client = objectLink(host, "owner");
	try {
		const old = await openObject(client, original, "one");
		expect(old.getSnapshot()).toEqual({ status: "ready", value: { title: "Weekend" } });
	} finally {
		client.close();
		await host.close();
	}
	expect(books.review({ ...original, version: 2 }).required).toEqual([]);
});

it("records changed view constraints and when an optional property becomes guaranteed", () => {
	const optional = defineObject({
		...previous,
		view: Type.Object({ title: Type.Optional(text), locked: Type.Boolean() }),
	});
	const revised = defineObject({
		...previous,
		version: 2,
		view: Type.Object(previous.view.properties, { additionalProperties: false }),
	});
	const history = objectHistory(optional).next(revised);
	expect(history.revisions[0]?.changes).toEqual(
		expect.arrayContaining([
			{ kind: "change", group: "view" },
			{ kind: "change", group: "view", name: "title" },
		]),
	);
});

it("derives an additive version without any mapping and keeps new operations off older handles", async () => {
	const base = defineObject({
		name: current.name,
		version: 1,
		key: text,
		view: Type.Object({ name: text }, { additionalProperties: false }),
		methods: { save: current.methods.save },
	});
	const host = new ObjectHost([objectHistory(base).next(current).serve(service())]);
	const client = objectLink(host, "owner");
	try {
		const old = await openObject(client, base, "one");
		await expect(old.call("save", "title")).resolves.toBe("title");
		expect(old.getSnapshot()).toEqual({ status: "ready", value: { name: "title" } });
		const key = await client.call({ op: "open", type: base.name, version: 1, key: "one" });
		if (typeof key !== "string") throw Error("Missing handle");
		await expect(client.call({ op: "change", key, input: { method: "count", input: null } })).rejects.toThrow();
	} finally {
		client.close();
		await host.close();
	}
});

it("rejects invalid upgrade descriptions from untyped callers before serving older clients", () => {
	const history = objectHistory(previous);
	// @ts-expect-error A key converter must be a function.
	expect(() => history.next(current, { key: "same" })).toThrow(/conversion function/);
	// @ts-expect-error Unknown categories cannot rename parts of the contract.
	expect(() => history.next(current, { rename: { nodes: {} } })).toThrow(/rename group/);
	// @ts-expect-error Unknown methods cannot be converted.
	expect(() => history.next(current, { methods: { obsolete: () => null } })).toThrow(/methods.obsolete/);
	// @ts-expect-error A target name must exist in the new method set.
	expect(() => history.next(current, { rename: { ...aliases, methods: { rename: "absent" } } })).toThrow(
		/rename for methods/,
	);
	expect(history.revisions).toHaveLength(0);
});

it("retires a removed selector without disconnecting older clients from their view", async () => {
	const legacy = defineObject({ ...previous, fields: { ...previous.fields, obsolete: label } });
	const history = objectHistory(legacy).next(current, { rename: aliases, member: () => undefined });
	const host = new ObjectHost([history.serve(service())]);
	const link = host.connect("owner");
	try {
		await expect(
			link.call({
				op: "observe",
				type: legacy.name,
				version: 1,
				key: "item",
				member: { kind: "field", name: "obsolete" },
			}),
		).rejects.toThrow();
		const view = await openObject(link, legacy, "item");
		await expect(view.call("rename", "ok")).resolves.toBe("ok");
	} finally {
		await host.close();
	}
});

it("reports a host move and serves a converted scalar view to existing clients", async () => {
	const initial = defineObject({
		name: "visitors",
		version: 1,
		key: Type.Null(),
		view: text,
		methods: {},
		fields: { name: label },
	});
	const moved = defineObject({
		name: "visitors",
		version: 2,
		key: Type.Null(),
		view: Type.Integer(),
		methods: {},
		host: "central",
	});
	const versions = objectHistory(initial);
	expect(() => versions.next(moved)).toThrow(/changed view/);
	expect(() => versions.next(moved, { rename: { view: {} } })).toThrow(/object schemas/);
	const upgraded = versions.next(moved, { view: (value) => String(value), member: () => undefined });
	expect(upgraded.revisions[0]?.changes).toEqual(
		expect.arrayContaining([
			{ kind: "change", group: "host" },
			{ kind: "change", group: "view" },
			{ kind: "remove", group: "fields", name: "name" },
		]),
	);
	const extended = defineObject({
		...moved,
		version: 3,
		methods: { visit: { input: Type.Null(), result: Type.Integer() } },
	});
	let count = 17;
	const latest = provideObject<typeof extended, string>(extended, {
		allow: () => true,
		open: () => ({ read: () => count, methods: { visit: () => ++count } }),
	});
	expect(objectHistory(extended).serve(latest)).toBe(latest);
	const host = new ObjectHost([upgraded.next(extended).serve(latest)]);
	const link = host.connect("owner");
	try {
		const old = await openObject(link, initial, null);
		expect(old.getSnapshot()).toEqual({ status: "ready", value: "17" });
		const numeric = await openObject(link, moved, null);
		expect(numeric.getSnapshot()).toEqual({ status: "ready", value: 17 });
		const current = await openObject(link, extended, null);
		expect(await current.call("visit", null)).toBe(18);
		await expect.poll(old.getSnapshot).toEqual({ status: "ready", value: "18" });
		await expect.poll(numeric.getSnapshot).toEqual({ status: "ready", value: 18 });
	} finally {
		await host.close();
	}
});

it("records each computed method conversion once for the entire history", async () => {
	let reads = 0;
	const upgrade: ObjectUpgrade<typeof previous, typeof current> = {
		rename: aliases,
		get methods() {
			const prefix = ++reads === 1 ? "v1." : "unexpected.";
			return {
				rename: (input: string) => ({ method: "save" as const, input: prefix + input, result: (v: string) => v }),
			};
		},
	};
	const history = objectHistory(previous).next(current, upgrade);
	const host = new ObjectHost([history.serve(service())]);
	try {
		const old = await openObject(host.connect("owner"), previous, "item");
		await expect(old.call("rename", "one")).resolves.toBe("v1.one");
		await host.replace([history.serve(service())]);
		await expect(old.call("rename", "two")).resolves.toBe("v1.two");
		expect(reads).toBe(1);
	} finally {
		await host.close();
	}
});
