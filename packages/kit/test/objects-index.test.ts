import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { bytes, createObjectIndex, defineObject, ObjectClient, ObjectHost, provideObject } from "@tome/kit/objects";

const card = Type.Object({ id: Type.String(), score: Type.Integer(), hidden: Type.Boolean() });
const board = defineObject({
	name: "scores",
	version: 1,
	key: Type.Null(),
	view: Type.Null(),
	methods: {},
	keyed: { byId: { key: Type.String(), value: Type.Union([card, Type.Null()]) } },
	queries: {
		top: {
			input: Type.Integer({ minimum: 1, maximum: 4 }),
			value: Type.Object({ items: Type.Array(card), hasMore: Type.Boolean() }),
		},
	},
});

function scores() {
	return createObjectIndex(card, {
		capacity: 4,
		key: (row) => row.id,
		compare: (left, right) => right.score - left.score,
	});
}

it("orders tied rows by key and keeps the last valid index on a rejected update", () => {
	const index = scores();
	const changed = vi.fn();
	const unsubscribe = index.subscribe(changed);
	const first = { id: "b", score: 1, hidden: false };
	index.set(first);
	first.score = 99;
	index.set({ ...first, id: "a", score: 1 });
	index.set({ ...first, score: 1 });
	expect(index.page(2).items.map((row) => row.id)).toEqual(["a", "b"]);
	expect(index.get("b")?.score).toBe(1);
	expect(Object.isFrozen(index.get("a"))).toBe(true);
	expect(() => index.set({ ...first, score: 1.5 })).toThrow();
	expect(() => index.page(0)).toThrow();
	expect(changed).toHaveBeenCalledTimes(2);
	unsubscribe();
	index.set({ ...first, id: "c" });
	index.set({ ...first, id: "d" });
	expect(() => index.set({ ...first, id: "overflow" })).toThrow(RangeError);
	index.set({ ...first, score: 100 });
	expect(index.page(1)).toEqual({ items: [{ ...first, score: 100 }], hasMore: true });
	index.remove("b");
	expect(index.get("b")).toBeUndefined();
	expect(index.page(4).items.map((row) => row.id)).toEqual(["c", "d", "a"]);
	expect(changed).toHaveBeenCalledTimes(2);
});

it("leaves every row intact when a selector tries to edit the same index", () => {
	let remove = () => {};
	const index = createObjectIndex(card, {
		capacity: 2,
		key: (row) => row.id,
		compare(a, b) {
			remove();
			return b.score - a.score;
		},
	});
	const row = { id: "a", score: 5, hidden: false };
	const other = { ...row, id: "b", score: 3 };
	index.set(row);
	index.set(other);
	const changed = vi.fn();
	index.subscribe(changed);
	remove = () => index.remove(row.id);
	expect(() => index.set({ ...row, score: 6 })).toThrow(/during selection/);
	expect(() =>
		index.page(2, () => {
			index.set({ ...other, score: 1 });
			return true;
		}),
	).toThrow(/during selection/);
	expect(index.page(2).items).toEqual([row, other]);
	expect(changed).not.toHaveBeenCalled();
	remove = () => {};
	index.set({ ...other, score: 8 });
	expect(index.page(1).items[0]).toEqual(index.get("b"));
});

it("filters before paging and keeps mounted queries and keys current across edits and revocation", async () => {
	const index = scores();
	const visible = { id: "public", score: 3, hidden: false };
	const hidden = { id: "private", score: 8, hidden: true };
	index.set(visible);
	index.set(hidden);
	const host = new ObjectHost([
		provideObject<typeof board, string>(board, {
			allow: () => true,
			permissions: {
				grants: ({ principal }) => (principal === "owner" ? ["lookup"] : []),
				keyed: { byId: "lookup" },
			},
			open: ({ principal, invalidate }) => ({
				read: () => null,
				methods: {},
				keyed: { byId: (id) => index.get(id) ?? null },
				queries: { top: (limit) => index.page(limit, (row) => !row.hidden || principal === "owner") },
				close: index.subscribe(invalidate),
			}),
		}),
	]);
	const owner = new ObjectClient(),
		guest = new ObjectClient();
	owner.connect(host.connect("owner"));
	guest.connect(host.connect("guest"));
	const item = owner.keyed(board, null, "byId", "private");
	const denied = guest.keyed(board, null, "byId", "private");
	const first = guest.query(board, null, "top", 1);
	const full = owner.query(board, null, "top", 2);
	const detach = [item, denied, first, full].map((view) => view.subscribe(() => {}));
	try {
		await Promise.all([item.refresh(), denied.refresh(), first.refresh(), full.refresh()]);
		expect(denied.getSnapshot()).toEqual({ status: "unavailable" });
		expect(item.getSnapshot()).toMatchObject({ value: hidden });
		expect(first.getSnapshot()).toMatchObject({ value: { items: [visible], hasMore: false } });
		expect(full.getSnapshot()).toMatchObject({ value: { items: [hidden, visible], hasMore: false } });
		const promoted = { ...hidden, hidden: false };
		index.set(promoted);
		await expect.poll(() => first.getSnapshot()).toMatchObject({ value: { items: [promoted], hasMore: true } });
		index.remove(promoted.id);
		await expect.poll(() => item.getSnapshot()).toEqual({ status: "ready", value: null });
		expect(first.getSnapshot()).toMatchObject({ value: { items: [visible], hasMore: false } });
		host.revoke((principal) => principal === "owner");
		expect(item.getSnapshot()).toEqual({ status: "unavailable" });
		expect(full.getSnapshot()).toEqual({ status: "unavailable" });
		expect(first.getSnapshot().status).toBe("ready");
	} finally {
		for (const stop of detach) stop();
		guest.close();
		owner.close();
		await host.close();
	}
});

it("keeps the previous page when indexing fails, and treats repeated removal as a no-op", () => {
	const invalid = { capacity: 0, key: () => "a", compare: () => 0 };
	expect(() => createObjectIndex(card, invalid)).toThrow(RangeError);
	expect(() => createObjectIndex(Type.Object({ data: bytes() }), { ...invalid, capacity: 1 })).toThrow("JSON schema");
	const index = createObjectIndex(card, { capacity: 2, key: (row) => row.id, compare: () => Number.NaN });
	const row = { id: "a", score: 1, hidden: false };
	index.set(row);
	const changed = vi.fn();
	index.subscribe(changed);
	expect(() => index.set({ ...row, id: "" })).toThrow("key");
	expect(() => index.set({ ...row, id: "b" })).toThrow("comparison");
	index.remove("b");
	expect(index.page(2)).toEqual({ items: [row], hasMore: false });
	expect(changed).not.toHaveBeenCalled();
});

it("matches sorted visible pages after every single-row change, including moves through ties", () => {
	const index = scores();
	const visible = (item: { hidden: boolean }) => !item.hidden;
	const rows = ["a", "b", "c", "d"].map((id, i) => ({ id, score: i, hidden: i === 2 }));
	for (const row of rows) index.set(row);
	for (const row of rows) {
		for (const score of [-1, 0, 1, 2, 3, 4]) {
			row.score = score;
			index.set(row);
			const ordered = rows.filter(visible).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
			expect(index.page(2, visible)).toEqual({ items: ordered.slice(0, 2), hasMore: ordered.length > 2 });
		}
	}
});
