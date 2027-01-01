import { MemoryConversationStore, SqliteConversationStore } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import { createQueryProjection, defineTable, type TablePageCursor } from "../src/index.ts";

const work = defineTable(
	"work",
	Type.Object({
		team: Type.String(),
		owner: Type.Union([Type.Null(), Type.String()]),
		rank: Type.Union([Type.Null(), Type.String(), Type.Boolean(), Type.Number()]),
	}),
);
const owners = defineTable("owners", Type.Object({ active: Type.Boolean() }));

describe.each(["memory", "sqlite"] as const)("%s field queries", (engine) => {
	it("keeps filters, scalar types and the cursor tie-breaker identical to callback selectors", async () => {
		const db = engine === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
		const store = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
		try {
			const ranks = ["Ā", "文", null, false, "7", 7, true, 1, -1, 1, 0, "\uE000", "🌐", null, "a", "a\0b"];
			await store.transaction(async ({ store: tx }) => {
				for (const [index, rank] of ranks.entries()) {
					await work.put(tx, String(index), { owner: null, team: "A", rank });
					await work.put(tx, `X${index}`, { owner: "unknown", team: "B", rank });
				}
				await work.delete(tx, "X0");
			});
			const matching = work.query().where("team", { op: "eq", value: "A" });
			const first = await matching.page(store, { limit: 2 });
			expect(first.items.map((row) => row.key)).toEqual(["0", "1"]);
			if (!first.next) throw new Error("Expected a second page");
			const second = await matching.page(store, { limit: 2, after: first.next });
			expect(second.items.map((row) => row.key)).toEqual(["10", "11"]);
			const names = ["A"];
			const q = work.query().where("team", { op: "in", values: names });
			names.push("B");
			const legacy = work.query().where((row) => row.value.team, { op: "eq", value: "A" });
			for (const direction of ["asc", "desc"] as const) {
				const direct = q.orderBy("rank", direction);
				const reference = legacy.orderBy((row) => row.value.rank, direction);
				let expected = await reference.page(store, { limit: 3 });
				let page = await direct.page(store, { limit: 3 });
				for (let i = 0; i < ranks.length; i++) {
					expect(page).toEqual(expected);
					if (!expected.next) break;
					const options = { limit: 3, after: expected.next };
					expected = await reference.page(store, options);
					page = await direct.page(store, options);
				}
				expect(page.next).toBeUndefined();
			}
			for (const value of ranks) {
				const projected = q.where("rank", { op: "eq", value });
				expect((await projected.page(store, { limit: 50 })).items.map((row) => row.value.rank)).toEqual(
					ranks.filter((rank) => rank === value),
				);
			}
			expect(
				(await q.where("team", { op: "startsWith", value: "A" }).page(store, { limit: 50 })).items,
			).toHaveLength(ranks.length);
			// @ts-expect-error Fields are checked against the current row shape.
			q.where("missing", { op: "eq", value: 0 });
			// @ts-expect-error A filter cannot widen the field to an unrelated type.
			q.where("team", { op: "eq", value: 7 });
			// @ts-expect-error Only scalar fields are sortable.
			q.select(() => ({ data: [1] })).orderBy("data");
		} finally {
			await store.close();
			await db?.close();
		}
	});

	it("keeps object and array comparisons structural when the storage index only knows scalars", async () => {
		const db = engine === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
		const store = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
		const table = defineTable(
			"locations",
			Type.Object({ point: Type.Object({ x: Type.Number(), y: Type.Number() }), names: Type.Array(Type.String()) }),
		);
		try {
			await store.transaction(async ({ store: tx }) => {
				await table.put(tx, "a", { point: { x: 1, y: 2 }, names: ["left", "right"] });
				await table.put(tx, "b", { point: { x: 2, y: 1 }, names: ["right", "left"] });
			});
			const target = { y: 2, x: 1 };
			const matches = table.query().where("point", { op: "eq", value: target });
			target.x = 2;
			const keys = async (q: typeof matches) => (await q.page(store, { limit: 10 })).items.map((r) => r.key);
			expect(await keys(matches)).toEqual(["a"]);
			expect(await keys(table.query().where("names", { op: "notIn", values: [["left", "right"]] }))).toEqual(["b"]);
		} finally {
			await store.close();
			await db?.close();
		}
	});

	it("pages mixed field directions without materializing the collection", async () => {
		const db = engine === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
		const store = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
		try {
			const ranks = ["a", true, "a", null, 1, "😀", "a", 1, null, 0, -1, false];
			await store.transaction(async ({ store: tx }) => {
				for (const [i, rank] of ranks.entries()) {
					for (const team of ["A", "B", "C"]) {
						await work.put(tx, `${team}${i}`, { team, rank, owner: i % 2 ? "Sam" : null });
					}
				}
				await work.delete(tx, "B2");
				await work.put(tx, "A5", { team: "B", rank: 0, owner: null });
			});
			const rows = work.query().where("team", { op: "in", values: ["A", "B"] });
			for (const direction of ["asc", "desc"] as const) {
				const expected = await rows
					.orderBy((row) => row.value.rank, direction)
					.thenBy((row) => row.value.team, "desc")
					.thenBy((row) => row.value.owner)
					.page(store, { limit: 100 });
				const actual = rows.orderBy("rank", direction).thenBy("team", "desc").thenBy("owner");
				let cursor: TablePageCursor | undefined;
				const items = [];
				do {
					const page = await actual.page(store, { limit: 2, maxRows: 3, ...(cursor && { after: cursor }) });
					items.push(...page.items);
					cursor = page.next;
					expect(items.length).toBeLessThanOrEqual(expected.items.length);
				} while (cursor);
				expect(items).toEqual(expected.items);
			}
		} finally {
			await store.close();
			await db?.close();
		}
	});

	it("keeps scalar comparisons, text boundaries and missing fields consistent across live pages", async () => {
		const db = engine === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
		const store = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
		const list = defineTable(
			"tasks",
			Type.Object({ name: Type.String(), score: Type.Optional(Type.Union([Type.Number(), Type.Null()])) }),
		);
		try {
			const names = ["", "😀", "B", "A", "B😀", "x\0y", "déjà", "école", "%._", "Z"];
			await store.transaction(async ({ store: tx }) => {
				for (const [i, name] of names.entries())
					await list.put(tx, String(i), { name, ...(i !== 1 && { score: i === 2 ? null : i - 3 }) });
			});
			const q = list.query();
			const queries = [
				q.where("name", { op: "startsWith", value: "" }),
				q.where("name", { op: "startsWith", value: "%." }),
				q.where("name", { op: "endsWith", value: "😀" }),
				q.where("name", { op: "endsWith", value: "" }),
				q.where("name", { op: "endsWith", value: "y" }),
				q.where("name", { op: "contains", value: "\0" }),
				q.where("name", { op: "contains", value: "é" }),
				q.where("score", { op: "isNull" }),
				q.where("score", { op: "isNotNull" }),
				q.where("score", { op: "ne", value: null }),
				q.where("score", { op: "notIn", values: [null, 0, 1] }),
				q.where("score", { op: "notIn", values: [] }),
				q.where("score", { op: "gte", value: 0 }).where("score", { op: "lt", value: 5 }),
				q.where("name", { op: "gt", value: "A" }).where("name", { op: "lte", value: "école" }),
			];
			const all = {
				documents: {
					scan: store.documents.scan.bind(store.documents),
					snapshot: store.documents.snapshot.bind(store.documents),
				},
			};
			for (const filtered of queries) {
				const sorted = filtered.orderBy("name").thenBy("score", "desc");
				const expected = await sorted.page(all, { limit: 2 });
				expect(await sorted.page(store, { limit: 2, maxRows: 3 })).toEqual(expected);
			}
			const legacy = {
				documents: {
					...all.documents,
					selectPage: () => {
						throw Error("Reader only supports basic equality");
					},
				},
			};
			const sorted = q.orderBy("name").thenBy("score");
			expect(await sorted.page(legacy, { limit: 3 })).toEqual(await sorted.page(all, { limit: 3 }));
			const query = q.where("score", { op: "gt", value: 1 }).orderBy("score", "desc").thenBy("name");
			const view = createQueryProjection(store, {
				query,
				page: { limit: 2, maxRows: 3 },
				authorize: async () => true,
			}).live();
			const stop = view.subscribe(() => {});
			try {
				await expect
					.poll(() => view.getSnapshot())
					.toMatchObject({ status: "ready", value: { items: [{ key: "9" }, { key: "8" }] } });
				await list.put(store, "1", { name: "most recent", score: 30 });
				await expect
					.poll(() => view.getSnapshot())
					.toMatchObject({ status: "ready", value: { items: [{ key: "1" }, { key: "9" }] } });
			} finally {
				stop();
			}
		} finally {
			await store.close();
			await db?.close();
		}
	});
	it("uses the portable reader for unusual field names, absent fields and long filters", async () => {
		const db = engine === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
		const store = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
		const rows = defineTable(
			"labels",
			Type.Object({ "label.value": Type.Optional(Type.Number()), team: Type.String() }),
		);
		try {
			await rows.put(store, "a", { team: "A", "label.value": 2 });
			await rows.put(store, "b", { team: "B" });
			await rows.put(store, "c", { team: "A", "label.value": 1 });
			const plan = rows.query();
			const keys = async (q: typeof plan) => (await q.page(store, { limit: 5 })).items.map((row) => row.key);
			expect(await keys(plan.orderBy("label.value"))).toEqual(["b", "c", "a"]);
			expect(await keys(plan.where("label.value", { op: "eq", value: 1 }))).toEqual(["c"]);
			let many = plan;
			for (let i = 0; i < 33; i++) many = many.where("team", { op: "eq", value: "A" });
			expect(await keys(many)).toEqual(["a", "c"]);
			expect(await keys(plan.where("label.value", { op: "isNull" }))).toEqual(["b"]);
			expect((await plan.innerJoin(owners.query(), () => null).page(store, { limit: 1 })).items).toEqual([]);
		} finally {
			await store.close();
			await db?.close();
		}
	});
});

it("paginates past large integers stored more precisely by SQLite than the bound cursor", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	try {
		for (const [key, rank] of [2 ** 60, 2 ** 60, 2 ** 63, Number.MAX_VALUE].entries())
			await work.put(store, String(key), { rank, owner: null, team: "client" });
		for (const direction of ["asc", "desc"] as const) {
			let cursor: TablePageCursor | undefined;
			const found = [];
			const plan = work.query().orderBy("rank", direction);
			for (let i = 0; i < 5; i++) {
				const page = await plan.page(store, { limit: 1, ...(cursor && { after: cursor }) });
				found.push(...page.items.map((r) => r.key));
				cursor = page.next;
				if (!cursor) break;
			}
			expect(found).toEqual(direction === "asc" ? ["0", "1", "2", "3"] : ["3", "2", "0", "1"]);
		}
	} finally {
		await store.close();
		await db.close();
	}
});

it("captures named fields, rejects malformed requests and excludes retired keys on every selection", async () => {
	const store = new MemoryConversationStore();
	try {
		const scope = { kind: "session", sessionId: "tome.tables" } as const;
		const page = { scope, name: "tome.table.owners", limit: 10, filters: [] };
		await owners.put(store, "a", { active: false });
		await owners.delete(store, "a");
		const query = { ...page, includeRetired: true };
		expect(await store.documents.selectPage?.(query)).toEqual([]);
		await owners.put(store, "b", { active: true });
		const picked = await store.documents.selectPage?.({ ...page, keys: ["absent", "b", "a", "b"] });
		expect(picked?.map((row) => row.identity.key)).toEqual(["b"]);
		for (const input of [
			{ filters: [{ field: "x", values: [{}] }] },
			{ filters: [{ field: "x", values: "a" }] },
			{ filters: [{ field: 42, values: [] }] },
			{ order: { field: "x", direction: "backwards" } },
			{ order: { field: 42, direction: "asc" } },
			{ filters: [{ field: "x", op: "unknown", values: [] }] },
			{ filters: [{ field: "x", op: "isNull", values: [1] }] },
			{ filters: [{ field: "x", op: "lt", values: [null] }] },
			{ filters: [{ field: "x", op: "contains", values: [1] }] },
			{ order: null },
			{ thenBy: [{ field: "x", direction: "asc" }] },
			{ order: { field: "x", direction: "asc" }, thenBy: "x" },
			{ order: { field: "x", direction: "asc" }, thenBy: [{ field: "y", direction: 2 }] },
			{
				order: { field: "x", direction: "asc" },
				thenBy: [{ field: "y", direction: "desc" }],
				after: { key: "a", value: 1 },
			},
			{ after: { key: "a", thenValues: [1] } },
		]) {
			// @ts-expect-error A storage request can come from an untyped caller.
			await expect(store.documents.selectPage?.({ ...page, ...input })).rejects.toThrow(TypeError);
		}
		await store.documents.mutate({ scope, name: page.name, key: "nested" }, () => ({
			document: {
				incarnation: 1,
				version: 1,
				history: "latest",
				forkPolicy: "initial",
				retired: false,
				value: { active: { x: true } },
			},
			result: null,
		}));
		await expect(
			store.documents.selectPage?.({ ...page, order: { field: "active", direction: "asc" } }),
		).rejects.toThrow(/sort field/);
		// @ts-expect-error JavaScript callers can send strings in place of the list.
		await expect(store.documents.selectPage?.({ ...page, keys: "x" })).rejects.toThrow(TypeError);
		await expect(
			// @ts-expect-error An ordered cursor always describes the last seen key.
			store.documents.selectPage?.({ ...page, after: { value: 1 }, order: { field: "n", direction: "desc" } }),
		).rejects.toThrow(TypeError);
	} finally {
		await store.close();
	}
});

it("loads only matching rows for selective joins and sorted SQLite live pages", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	try {
		await store.transaction(async ({ store: tx }) => {
			for (let i = 0; i < 150; i++) {
				await work.put(tx, String(i), { team: i < 4 ? "A" : "B", rank: i, owner: i === 3 ? null : String(i % 2) });
				await owners.put(tx, String(i), { active: i % 2 === 0 });
			}
		});
		const scan = vi.spyOn(store.documents, "scan");
		const selected = work.query().where("team", { op: "eq", value: "A" });
		const page = await work.query().orderBy("rank", "desc").page(store, { limit: 3, maxRows: 4 });
		expect(page.items.map((r) => r.key)).toEqual(["149", "148", "147"]);
		const opts = { limit: 3, maxRows: 4 };
		const named = owners.query().where("active", { op: "eq", value: true });
		const query = selected.leftJoin(named, (row) => row.value.owner).orderBy((row) => row.value.left.rank);
		const first = await query.page(store, opts);
		expect(first.items.map((row) => row.value.right?.active)).toEqual([true, undefined, true]);
		expect(first.next).toBeDefined();
		expect(scan).not.toHaveBeenCalled();
		const view = createQueryProjection(store, { query, page: opts, authorize: async () => true }).live();
		const off = view.subscribe(() => {});
		try {
			await expect.poll(() => view.getSnapshot()).toMatchObject({ status: "ready", value: first });
			await owners.delete(store, "0");
			await expect
				.poll(() => view.getSnapshot())
				.toMatchObject({
					status: "ready",
					value: { items: [{ value: { right: null } }, { value: { right: null } }, { value: { right: null } }] },
				});
		} finally {
			off();
		}
		await expect(
			selected.innerJoin(owners.query(), (row) => row.value.owner).page(store, { limit: 1, maxRows: 2 }),
		).rejects.toThrow(/materialized/);
	} finally {
		await store.close();
		await db.close();
	}
});
