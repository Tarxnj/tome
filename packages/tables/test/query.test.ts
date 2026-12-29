import { MemoryConversationStore, SqliteConversationStore, type ConversationReadStore } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { Type } from "typebox";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { createQueryProjection, defineTable, type TableCondition, type TablePageCursor } from "../src/index.ts";

const tickets = defineTable(
	"inbox.tickets",
	Type.Object({
		owner: Type.Union([Type.String(), Type.Null()]),
		status: Type.String(),
		priority: Type.Integer(),
		title: Type.String(),
	}),
);
const people = defineTable("inbox.people", Type.Object({ name: Type.String(), team: Type.String() }));
const grants = defineTable("inbox.grants", Type.Object({ active: Type.Boolean() }));
async function fixture(kind: "memory" | "sqlite") {
	const db = kind === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
	const store = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
	return {
		store,
		close: async () => {
			await store.close();
			await db?.close();
		},
	};
}
const joined = () =>
	tickets
		.query()
		.where((row) => row.value.status, { op: "in", values: ["open", "waiting"] })
		.innerJoin(
			people.query().where((row) => row.value.team, { op: "eq", value: "support" }),
			(row) => row.value.owner,
			(row) => row.key,
		)
		.select(({ value }) => ({ title: value.left.title, priority: value.left.priority, owner: value.right.name }));
async function authorize(read: ConversationReadStore) {
	if (!(await grants.get(read, "reader"))?.active) throw new Error("Access ended");
	return true;
}

describe.each(["memory", "sqlite"] as const)("%s relational query", (kind) => {
	it("pages by key below the size of the full table in direct, transactional and live reads", async () => {
		const { store, close } = await fixture(kind);
		const ordered = ["1", "A", "a", "é", "\uE000", "😀", "𠀀"];
		const page = createQueryProjection(store, {
			query: people.query(),
			page: { limit: 2, maxRows: 3 },
			authorize: async () => true,
		});
		try {
			await store.transaction(async ({ store: tx }) => {
				for (const id of ordered.toReversed()) await people.put(tx, id, { name: id, team: "active" });
				await people.put(tx, "B", { name: "retired", team: "one" });
				await people.delete(tx, "B");
				await grants.put(tx, "0", { active: true });
				const first = await people.query().page(tx, { limit: 2, maxRows: 3 });
				expect(first.items.map(({ key }) => key)).toEqual(ordered.slice(0, 2));
			});
			const seen: string[] = [];
			let result = await page.read();
			for (;;) {
				seen.push(...result.items.map((item) => item.key));
				if (!result.next) break;
				result = await people.query().page(store, { limit: 2, maxRows: 3, after: result.next });
			}
			expect(seen).toEqual(ordered);
			const live = page.live();
			const off = live.subscribe(() => {});
			try {
				await expect
					.poll(() => live.getSnapshot())
					.toMatchObject({ status: "ready", value: { items: [{ key: "1" }, { key: "A" }] } });
				await people.delete(store, "1");
				await expect
					.poll(() => live.getSnapshot())
					.toMatchObject({ status: "ready", value: { items: [{ key: "A" }, { key: "a" }] } });
			} finally {
				off();
			}
			await expect(people.query().page(store, { limit: 2, maxRows: 1 })).rejects.toThrow(/materialized/);
			expect(
				(
					await people
						.query()
						.where(({ key }) => key, { op: "eq", value: "𠀀" })
						.page(store, { limit: 1 })
				).items[0]?.key,
			).toBe("𠀀");
		} finally {
			await close();
		}
	});
	it("keeps a bounded authorized live join equal to fresh reads across ordering and committed changes", async () => {
		const { store, close } = await fixture(kind);
		try {
			await store.transaction(async ({ store: tx }) => {
				await people.put(tx, "a", { name: "Ada", team: "support" });
				await people.put(tx, "b", { name: "Bea", team: "sales" });
				await grants.put(tx, "reader", { active: true });
				await tickets.put(tx, "one", { owner: "a", status: "open", priority: 1, title: "First" });
				await tickets.put(tx, "two", { owner: "a", status: "waiting", priority: 2, title: "Second" });
				await tickets.put(tx, "hidden", { owner: "b", status: "open", priority: 9, title: "Private" });
				await tickets.put(tx, "closed", { owner: "a", status: "closed", priority: 8, title: "Closed" });
			});
			let direction: "asc" | "desc" = "asc";
			const projection = createQueryProjection(store, {
				query: () => joined().orderBy((row) => row.value.priority, direction),
				page: { limit: 2 },
				authorize,
			});
			const view = projection.live({ pollIntervalMs: 10 });
			const stop = view.subscribe(() => {});
			async function check(expected: string[]) {
				await vi.waitFor(async () => {
					const snapshot = view.getSnapshot();
					expect(snapshot.status).toBe("ready");
					if (snapshot.status !== "ready") throw new Error("Waiting for query");
					expect(snapshot.value.items.map((row) => row.value.title)).toEqual(expected);
					expect(snapshot.value).toEqual(await projection.read());
					expect(snapshot.value.items.length).toBeLessThanOrEqual(2);
				});
			}
			try {
				await check(["First", "Second"]);
				direction = "desc";
				await view.refresh();
				await check(["Second", "First"]);
				await tickets.put(store, "third", { owner: "a", status: "open", priority: 3, title: "Third" });
				await check(["Third", "Second"]);
				await people.put(store, "a", { name: "Ada revised", team: "support" });
				await vi.waitFor(() => {
					const snapshot = view.getSnapshot();
					expect(
						snapshot.status === "ready" && snapshot.value.items.every((row) => row.value.owner === "Ada revised"),
					).toBe(true);
				});
				await tickets.delete(store, "third");
				await check(["Second", "First"]);
				await expect(
					store.transaction(async ({ store: tx }) => {
						await tickets.delete(tx, "two");
						await people.delete(tx, "a");
						throw new Error("rollback");
					}),
				).rejects.toThrow("rollback");
				await view.refresh();
				await check(["Second", "First"]);
				await grants.put(store, "reader", { active: false });
				await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "unavailable" }));
				await expect(projection.read()).rejects.toThrow("Access ended");
				await grants.put(store, "reader", { active: true });
				await check(["Second", "First"]);
			} finally {
				stop();
			}
			expect(view.getSnapshot()).toEqual({ status: "loading" });
		} finally {
			await close();
		}
	});

	it("pages by stable keys after ties and a removed boundary, without offset duplicates", async () => {
		const { store, close } = await fixture(kind);
		try {
			for (const [key, priority] of [
				["a", 1],
				["b", 1],
				["c", 2],
				["d", 2],
			] as const)
				await tickets.put(store, key, { owner: null, status: "open", priority, title: key });
			const query = tickets.query().orderBy((row) => row.value.priority);
			const first = await store.readTransaction((read) => query.page(read, { limit: 2 }));
			expect(first.items.map((row) => row.key)).toEqual(["a", "b"]);
			const cursor = first.next;
			if (!cursor) throw new Error("Expected the next page");
			await tickets.delete(store, "b");
			await tickets.put(store, "aa", { owner: null, status: "open", priority: 1, title: "Before boundary" });
			const second = await store.readTransaction((read) => query.page(read, { limit: 2, after: cursor }));
			expect(second.items.map((row) => row.key)).toEqual(["c", "d"]);
			expect(second.next).toBeUndefined();
			await expect(
				query.orderBy((row) => row.value.priority, "desc").page(store, { limit: 2, after: cursor }),
			).rejects.toThrow(TypeError);
		} finally {
			await close();
		}
	});

	it("supports typed filters, duplicate-key hash joins, outer joins and null keys", async () => {
		const { store, close } = await fixture(kind);
		try {
			await tickets.put(store, "one", { owner: "support", status: "open", priority: 1, title: "An invoice" });
			await tickets.put(store, "two", { owner: null, status: "open", priority: 2, title: "A question" });
			await people.put(store, "a", { name: "Ada", team: "support" });
			await people.put(store, "b", { name: "Bea", team: "support" });
			const source = tickets
				.query()
				.where((row) => row.value.title, { op: "startsWith", value: "An" })
				.where((row) => row.value.priority, { op: "gte", value: 1 });
			const inner = source.innerJoin(
				people.query(),
				(row) => row.value.owner,
				(row) => row.value.team,
			);
			expect((await inner.page(store, { limit: 5 })).items.map((row) => row.value.right.name)).toEqual([
				"Ada",
				"Bea",
			]);
			const outer = tickets.query().leftJoin(
				people.query(),
				(row) => row.value.owner,
				(row) => row.value.team,
			);
			expect((await outer.page(store, { limit: 5 })).items.map((row) => row.value.right?.name ?? null)).toEqual([
				"Ada",
				"Bea",
				null,
			]);
			const list = ["open"];
			const captured = tickets.query().where((row) => row.value.status, { op: "notIn", values: list });
			list.length = 0;
			expect((await captured.page(store, { limit: 5 })).items).toEqual([]);
			for (const [condition, expected] of [
				[{ op: "eq", value: "open" }, 2],
				[{ op: "ne", value: "open" }, 0],
				[{ op: "contains", value: "pen" }, 2],
				[{ op: "endsWith", value: "en" }, 2],
			] as const)
				expect(
					(
						await tickets
							.query()
							.where((row) => row.value.status, condition)
							.page(store, { limit: 5 })
					).items,
				).toHaveLength(expected);
			expect(
				(
					await tickets
						.query()
						.where((row) => row.value.owner, { op: "isNull" })
						.page(store, { limit: 5 })
				).items.map((row) => row.key),
			).toEqual(["two"]);
			await expect(inner.page(store, { limit: 5, maxRows: 1 })).rejects.toThrow(RangeError);
			const invalid = [
				// @ts-expect-error A condition cannot widen a number field to a string.
				tickets.query().where((row) => row.value.priority, { op: "eq", value: "bad" }),
				// @ts-expect-error A string operation needs a string column.
				tickets.query().where((row) => row.value.priority, { op: "contains", value: "bad" }),
				tickets.query().innerJoin(
					people.query(),
					(row) => row.value.priority,
					// @ts-expect-error The join keys must agree.
					(row) => row.key,
				),
			];
			for (const query of invalid) expect((await query.page(store, { limit: 5 })).items).toEqual([]);
		} finally {
			await close();
		}
	});
});

it("rejects invalid bounds, cursors and scalar selectors before publishing a page", async () => {
	const { store, close } = await fixture("memory");
	try {
		await tickets.put(store, "a", { owner: null, status: "open", priority: 1, title: "A" });
		const query = tickets.query();
		for (const limit of [0, -1, 1001, NaN, 1.5])
			await expect(query.page(store, { limit })).rejects.toThrow(RangeError);
		await expect(
			query.page(store, { limit: 1, after: { version: 1, key: "x", directions: ["asc"], values: [] } }),
		).rejects.toThrow(TypeError);
		await expect(query.orderBy(() => NaN).page(store, { limit: 1 })).rejects.toThrow(TypeError);
		await expect(query.page(store, { limit: 1, maxRows: 1.1 })).rejects.toThrow(/materialization/);
		for (const condition of [
			null,
			{ op: "eq" },
			{ op: "in", values: 1 },
			{ op: "lt", value: false },
			{ op: "contains", value: 8 },
			{ op: "other" },
		]) {
			expect(() => Reflect.apply(query.where, query, [() => 1, condition])).toThrow(/filter/);
		}
		expect(() => Reflect.apply(query.orderBy, query, [() => 1, "sideways"])).toThrow(/ordering/);
		expect(() => createQueryProjection({}, { query, page: { limit: 1 }, authorize })).toThrow(TypeError);
	} finally {
		await close();
	}
});

it("scans a self join once and scopes every execution to its own snapshot", async () => {
	const { store, close } = await fixture("memory");
	try {
		for (const [key, team] of [
			["a", "north"],
			["b", "south"],
			["c", "north"],
		] as const)
			await people.put(store, key, { name: key, team });
		const query = people
			.query()
			.innerJoin(
				people.query(),
				(row) => row.value.team,
				(row) => row.value.team,
			)
			.where((row) => row.value.left.name, { op: "ne", value: "b" })
			.orderBy((row) => row.value.right.name, "desc")
			.thenBy((row) => row.value.left.name);
		const docs = store.documents;
		if (!docs) throw Error("No document reader");
		const scan = vi.spyOn(docs, "scan");
		const page = await query.page({ documents: docs }, { limit: 4 });
		expect(page.items.map((item) => item.value.left.name + item.value.right.name)).toEqual(["ac", "cc", "aa", "ca"]);
		expect(scan).toHaveBeenCalledTimes(1);
		await people.delete(store, "c");
		expect((await query.page({ documents: docs }, { limit: 4 })).items).toHaveLength(1);
		expect(scan).toHaveBeenCalledTimes(2);
		const disabled = createQueryProjection(store, { authorize: async () => false, query, page: { limit: 4 } });
		await expect(disabled.read()).rejects.toThrow("access denied");
	} finally {
		await close();
	}
});

it("visits every matching row exactly once with descending then ascending keys and many ties", async () => {
	const { store, close } = await fixture("memory");
	try {
		const all = Array.from({ length: 173 }, (_, i) => ({
			status: "open",
			priority: (i * 43) % 7,
			title: String(i).padStart(3, "0"),
			owner: String(i % 3),
		}));
		await store.transaction(async ({ store }) => {
			for (const row of all) await tickets.put(store, row.title, row);
		});
		const sorted = all.toSorted((a, b) => b.priority - a.priority || a.owner.localeCompare(b.owner));
		const query = tickets
			.query()
			.orderBy((row) => row.value.priority, "desc")
			.thenBy((row) => row.value.owner);
		for (const limit of [1, 7, 80, 1000]) {
			const received = [];
			let page = await query.page(store, { limit });
			received.push(...page.items.map((row) => row.value));
			while (page.next && received.length <= all.length) {
				page = await query.page(store, { limit, after: page.next });
				received.push(...page.items.map((row) => row.value));
			}
			expect(received).toEqual(sorted);
		}
	} finally {
		await close();
	}
});

it("filters nullable fields and excludes null keys on either side of a join", async () => {
	expectTypeOf<{ op: "contains"; value: string }>().not.toExtend<TableCondition<null>>();
	expectTypeOf<{ op: "lt"; value: null }>().not.toExtend<TableCondition<string | null>>();
	const { store, close } = await fixture("memory");
	try {
		await people.put(store, "ada", { name: "Ada", team: "support" });
		await tickets.put(store, "assigned", { title: "Assigned", status: "open", priority: 1, owner: "ada" });
		await tickets.put(store, "waiting", { title: "Waiting", status: "open", priority: 2, owner: null });
		const assigned = tickets
			.query()
			.where((ticket) => ticket.value.owner, { op: "startsWith", value: "a" })
			.where((ticket) => ticket.value.owner, { op: "lt", value: "b" });
		expect((await assigned.page(store, { limit: 5 })).items.map((row) => row.key)).toEqual(["assigned"]);
		const joined = people.query().innerJoin(
			tickets.query(),
			(person) => person.key,
			(ticket) => ticket.value.owner,
		);
		expect((await joined.page(store, { limit: 5 })).items.map((row) => row.value.right.title)).toEqual(["Assigned"]);
	} finally {
		await close();
	}
});

it("orders mixed scalars consistently and resumes a projection after each type boundary", async () => {
	const { store, close } = await fixture("memory");
	const mixed = defineTable("inbox.mixed", Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]));
	try {
		const ordered = [null, false, true, -2, 1, "z", "\uE000", "📝"];
		for (const [i, value] of ["📝", 1, "z", null, true, -2, "\uE000", false].entries())
			await mixed.put(store, String(i), value);
		const plan = mixed.query().orderBy((row) => row.value);
		let next: TablePageCursor | undefined;
		const read = createQueryProjection(store, {
			query: plan,
			page: () => ({ limit: 1, ...(next && { after: next }) }),
			authorize: async () => true,
		});
		for (const value of ordered) {
			const page = await read.read();
			expect(page.items.map((row) => row.value)).toEqual([value]);
			next = page.next;
		}
		expect(next).toBeUndefined();
		expect(
			(await plan.where((row) => row.value, { op: "isNotNull" }).page(store, { limit: 10 })).items.map(
				(row) => row.value,
			),
		).toEqual(ordered.slice(1));
		const numbers = plan
			.select((row) => (typeof row.value === "number" ? row.value : null))
			.orderBy((row) => row.value);
		for (const [op, cut] of [
			["lt", [-2]],
			["lte", [-2, 1]],
			["gt", []],
			["gte", [1]],
		] as const) {
			const page = await numbers.where((row) => row.value, { op, value: 1 }).page(store, { limit: 10 });
			expect(page.items.map((row) => row.value)).toEqual(cut);
		}
	} finally {
		await close();
	}
});
