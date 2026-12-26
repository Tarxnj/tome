import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { strict as assert } from "node:assert";
import { expect, it } from "vitest";
import { entryId, type ConversationId, type EntryId } from "../src/index.ts";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";

it.each(["create", "fork"])("guards a staged %s against another conversation taking its ID", async (kind) => {
	const store = new MemoryConversationStore();
	const root = await store.createConversation();
	const [entry] = await store.appendEntries(root.id, [{ kind: "note" }]);
	const options = {
		get metadata() {
			void store.createConversation({ idempotencyKey: "inner", metadata: { name: "inner" } });
			return { name: "outer" };
		},
	};
	const write =
		kind === "fork"
			? store.forkConversation(root.id, expectPresent(entry).id, options)
			: store.createConversation(options);
	await expect(write).rejects.toThrow(/changed during/);
	const saved = await store.createConversation({ idempotencyKey: "inner" });
	expect(saved.metadata).toEqual({ name: "inner" });
	expect((await store.createConversation()).id).toBe(saved.id + 1);
});

it("preserves an entry appended while reading the initial conversation state", async () => {
	const store = new MemoryConversationStore();
	const root = await store.createConversation();
	const creating = store.createConversation({
		get initialState() {
			void store.appendEntries(root.id, [{ kind: "first" }]);
			return [];
		},
	});
	await expect(creating).rejects.toThrow(/State changed/);
	const [entry] = await store.appendEntries(root.id, [{ kind: "second" }]);
	expect(entry?.seq).toBe(2);
});

it("paginates owned conversations through forks, rollback and unrelated rows", async () => {
	const store = new MemoryConversationStore();
	const ownerRunId = "writer";
	const root = await store.createConversation({ ownerRunId, metadata: { name: "root" } });
	const [entry] = await store.appendEntries(root.id, [{ kind: "note" }]);
	await expect(
		store.transaction(async ({ store: tx }) => {
			await tx.createConversation({ ownerRunId });
			throw new Error("rollback");
		}),
	).rejects.toThrow("rollback");
	await store.createConversation();
	const fork = await store.forkConversation(root.id, expectPresent(entry).id, { ownerRunId });
	await store.createConversation();
	const first = await store.listOwnedConversations(ownerRunId, 1);
	expect(first.next).toBe(String(root.id));
	expect(await store.listOwnedConversations(ownerRunId, 1, first.next)).toEqual({ items: [fork] });
	expect((await store.listConversations(2, first.next)).items.map((c) => c.id)).toEqual([2, 3]);
	Reflect.set(expectPresent(expectPresent(first.items[0]).metadata), "name", "changed");
	expect(await store.getConversation(root.id)).toEqual(root);
});

it("does not commit two entries with one ID if a memo builder appends during staging", async () => {
	const store = new MemoryConversationStore();
	const { id } = await store.createConversation();
	const outer = store.appendEntries(id, [{ kind: "outer" }], {
		memo: {
			scopeKey: "staged",
			makeValue() {
				void store.appendEntries(id, [{ kind: "inner" }]);
				return true;
			},
		},
	});
	await expect(outer).rejects.toThrow(/changed during append/);
	expect((await store.scanEntries({ conversationId: id }, 2)).items.map((e) => e.kind)).toEqual(["inner"]);
	expect(await store.getMemo("staged")).toBeUndefined();
});

it("keeps stored entries detached across snapshot reads, rollback and subsequent writes", async () => {
	const store = new MemoryConversationStore();
	const { id } = await store.createConversation();
	const data = { nested: { text: "saved" } };
	const rows = await store.appendEntries(id, [{ kind: "a", data }], { idempotencyKey: "first" });
	data.nested.text = "changed";
	const returned = expectPresent(rows[0]).data;
	if (returned && typeof returned === "object") Reflect.set(returned, "nested", null);
	await store.readTransaction(async (view) => {
		await expect(
			store.transaction(async (tx) => {
				await tx.store.appendEntries(id, [{ kind: "rolled back" }]);
				throw new Error("rollback");
			}),
		).rejects.toThrow("rollback");
		await store.transaction(async (tx) => {
			await tx.store.appendEntries(id, [{ kind: "second" }]);
		});
		await store.appendEntries(id, [{ kind: "third" }]);
		expect(await view.latestEntryId(id)).toBe(1);
		expect(await view.getEntry(id, entryId(2))).toBeUndefined();
		expect((await view.scanEntries({ conversationId: id }, 10)).items).toHaveLength(1);
	});
	const retry = await store.appendEntries(id, [], { idempotencyKey: "first" });
	expect(retry[0]?.data).toEqual({ nested: { text: "saved" } });
	expect((await store.scanEntries({ conversationId: id }, 5)).items.map((e) => e.kind)).toEqual([
		"a",
		"second",
		"third",
	]);
});

it("matches a copied-history model for all five-step sequences of appends and visible forks", async () => {
	type Step = { index: number; fork?: EntryId };
	async function explore(trace: Step[]) {
		const store = new MemoryConversationStore();
		const branches: { id: ConversationId; visible: EntryId[] }[] = [
			{ id: (await store.createConversation()).id, visible: [] },
		];
		let count = 0;
		for (const { index, fork } of trace) {
			const { id, visible } = expectPresent(branches[index]);
			if (fork === undefined) {
				const [row] = await store.appendEntries(id, [
					{ kind: "event", ...(count % 2 === 0 ? { head: "self" as const } : {}) },
				]);
				assertPresent(row);
				assert.equal(row.id, ++count);
				visible.push(row.id);
			} else {
				const child = await store.forkConversation(id, fork);
				branches.push({ id: child.id, visible: visible.slice(0, visible.indexOf(fork) + 1) });
			}
		}
		for (const [index, { id, visible }] of branches.entries()) {
			assert.equal(await store.latestEntryId(id), visible.at(-1));
			for (let i = 1; i <= count + 1; i++) {
				assert.equal(
					(await store.getEntry(id, entryId(i)))?.id,
					visible.find((n) => n === i),
				);
				assert.equal(
					(await store.findLatestHeadMarker(id, entryId(i)))?.id,
					visible.findLast((n) => n <= i && n % 2 === 1),
				);
			}
			for (const order of ["ascending", "descending"] as const) {
				for (let min = 1; min <= count + 1; min++)
					for (let max = 0; max <= count + 1; max++) {
						const query = { conversationId: id, order, minEntryId: entryId(min), maxEntryId: entryId(max) };
						const expected = visible.filter((n) => n >= min && n <= max);
						if (order === "descending") expected.reverse();
						let cursor: string | undefined;
						do {
							const page = await store.scanEntries(query, 1, cursor);
							assert.deepEqual(
								page.items.map((e) => e.id),
								expected.splice(0, 1),
							);
							assert.equal(page.next, expected.length ? String(expectPresent(page.items[0]).id) : undefined);
							cursor = page.next;
						} while (cursor);
					}
			}
			if (trace.length < 5) {
				await explore([...trace, { index }]);
				for (const fork of visible) await explore([...trace, { index, fork }]);
			}
		}
	}
	await explore([]);
});
