import { describe, expect, it } from "vitest";
import { Type } from "typebox";
import { expectCapability, expectPresent } from "../../../test/expect-present.ts";
import {
	createDocuments,
	defineDocument,
	MemoryConversationStore,
	type ConversationId,
	type ConversationStore,
	type EntryDraft,
} from "../src/index.ts";

const usage = {
	input: 1,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 1,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

async function exercise(mode: string, run: (store: ConversationStore, id: ConversationId) => Promise<void>) {
	const store = new MemoryConversationStore();
	const { id } = await store.createConversation();
	if (mode === "transaction") await store.transaction(({ store }) => run(store, id));
	else await run(store, id);
	return { store, id };
}

describe.each(["direct", "transaction"])("memory write reentry (%s)", (mode) => {
	it("keeps a retirement made inside a document updater", async () => {
		await exercise(mode, async (writer, conversationId) => {
			const docs = createDocuments(writer);
			const note = defineDocument({
				name: "note",
				scope: "conversation",
				schema: Type.String(),
				initial: () => "new",
			});
			const handle = await docs.create(note, { conversationId });
			let retirement: Promise<void> | undefined;
			const edit = docs.update(handle, () => {
				retirement = docs.retire(handle);
				return "stale";
			});
			await expect(edit).rejects.toThrow(/changed during/);
			await retirement;
			expect(await docs.open(note, { conversationId })).toBeUndefined();
		});
	});

	it.each([false, true])("retains the inner charge and rejects a stale append, empty: %s", async (empty) => {
		let calls = 0;
		const { store, id } = await exercise(mode, async (writer, id) => {
			let inner: Promise<void> | undefined;
			const append = writer.appendEntries(id, empty ? [] : [{ kind: "outer" }], {
				idempotencyKey: "append",
				usage: { bucket: "tools", key: "charged", usage },
				memo: {
					scopeKey: "receipt",
					makeValue() {
						calls++;
						inner = writer.recordUsage(id, "tools", "charged", usage);
						return "outer";
					},
				},
			});
			await expect(append).rejects.toThrow(/changed during append/);
			await inner;
			expect((await writer.getUsage(id)).tools.charged).toEqual(usage);
			expect(await writer.latestEntryId(id)).toBeUndefined();
			expect(await writer.getMemo("receipt")).toBeUndefined();
			await writer.appendEntries(id, [{ kind: "retry" }], {
				idempotencyKey: "append",
				usage: { bucket: "tools", key: "charged", usage },
			});
		});
		expect(calls).toBe(1);
		expect((await store.getUsage(id)).tools.charged?.totalTokens).toBe(2);
		expect((await store.scanEntries({ conversationId: id }, 5)).items.map((entry) => entry.kind)).toEqual(["retry"]);
	});

	it.each(["draft", "memo"])("rejects stale entry-time state after writes during %s staging", async (boundary) => {
		const { store, id } = await exercise(mode, async (writer, id) => {
			const pending: Promise<void>[] = [];
			const changeState = () => {
				pending.push(writer.putState(id, "phase", "intermediate"), writer.putState(id, "phase", "final"));
				return {};
			};
			const draft: EntryDraft =
				boundary === "draft"
					? {
							kind: "outer",
							get data() {
								return changeState();
							},
						}
					: { kind: "outer" };
			const options = boundary === "memo" ? { memo: { scopeKey: "receipt", makeValue: changeState } } : undefined;
			await expect(writer.appendEntries(id, [draft], options)).rejects.toThrow(/changed during append/);
			await Promise.all(pending);
			expect(await writer.getState(id, "phase")).toBe("final");
			expect(await writer.latestEntryId(id)).toBeUndefined();
			expect(await writer.getMemo("receipt")).toBeUndefined();
			const [entry] = await writer.appendEntries(id, [{ kind: "after" }]);
			expect(await writer.getState(id, "phase", { atEntryId: expectPresent(entry).id })).toBe("final");
		});
		expect(await store.getState(id, "phase")).toBe("final");
		expect(await store.latestEntryId(id)).toBe(1);
	});

	it("keeps a memo committed by an append callback", async () => {
		const { store } = await exercise(mode, async (writer, id) => {
			let inner: Promise<unknown> | undefined;
			const append = writer.appendEntries(id, [{ kind: "outer" }], {
				memo: {
					scopeKey: "receipt",
					makeValue() {
						inner = writer.putMemo("receipt", "inner", { ifAbsent: true });
						return "outer";
					},
				},
			});
			await expect(append).rejects.toThrow(/changed during append/);
			await inner;
			expect(await writer.getMemo("receipt")).toBe("inner");
			expect(await writer.latestEntryId(id)).toBeUndefined();
		});
		expect(await store.getMemo("receipt")).toBe("inner");
	});

	it("preserves an empty append receipt claimed during memo construction", async () => {
		const { store, id } = await exercise(mode, async (writer, id) => {
			let inner: Promise<unknown> | undefined;
			const append = writer.appendEntries(id, [{ kind: "outer" }], {
				idempotencyKey: "claim",
				memo: {
					scopeKey: "outer",
					makeValue() {
						inner = writer.appendEntries(id, [], { idempotencyKey: "claim" });
						return true;
					},
				},
			});
			await expect(append).rejects.toThrow(/changed during append/);
			await inner;
			expect(await writer.appendEntries(id, [{ kind: "retry" }], { idempotencyKey: "claim" })).toEqual([]);
			expect(await writer.getMemo("outer")).toBeUndefined();
		});
		expect(await store.latestEntryId(id)).toBeUndefined();
	});

	it("allows an empty append with no receipt while building a memo", async () => {
		const { store, id } = await exercise(mode, async (writer, id) => {
			let inner: Promise<unknown> | undefined;
			await writer.appendEntries(id, [{ kind: "outer" }], {
				memo: {
					scopeKey: "receipt",
					makeValue() {
						inner = writer.appendEntries(id, []);
						return true;
					},
				},
			});
			expect(await inner).toEqual([]);
		});
		expect(await store.latestEntryId(id)).toBe(1);
		expect(await store.getMemo("receipt")).toBe(true);
	});

	it("takes the current head after capturing append options", async () => {
		const { store, id } = await exercise(mode, async (writer, id) => {
			let reads = 0;
			let inner: Promise<unknown> | undefined;
			const append = writer.appendEntries(id, [{ kind: "stale" }], {
				get expectedHead() {
					reads++;
					inner = writer.appendEntries(id, [{ kind: "inner", head: "self" }]);
					return null;
				},
			});
			expect(await append).toEqual([]);
			expect(reads).toBe(1);
			await inner;
		});
		expect((await store.scanEntries({ conversationId: id }, 5)).items.map((entry) => entry.kind)).toEqual(["inner"]);
	});

	it("rejects a head change during an append after capturing the head", async () => {
		const { store, id } = await exercise(mode, async (writer, id) => {
			let inner: Promise<unknown> | undefined;
			const append = writer.appendEntries(
				id,
				[
					{
						kind: "stale",
						get head() {
							inner = writer.appendEntries(id, [{ kind: "inner", head: "self" }]);
							return "self" as const;
						},
					},
				],
				{ expectedHead: null },
			);
			await expect(append).rejects.toThrow(/changed during append/);
			await inner;
		});
		expect((await store.scanEntries({ conversationId: id }, 5)).items.map((entry) => entry.kind)).toEqual(["inner"]);
	});

	it.each([false, true])("rejects a state updater that commits a nested write, unchanged: %s", async (unchanged) => {
		const { store, id } = await exercise(mode, async (writer, id) => {
			await writer.putState(id, "counter", 0);
			let inner: Promise<void> | undefined;
			const update = writer.updateState<number>(
				id,
				"counter",
				(current) => {
					expect(current).toBe(0);
					inner = writer.putState(id, "counter", 1);
					return unchanged ? undefined : 99;
				},
				{ idempotencyKey: "update" },
			);
			await expect(update).rejects.toThrow(/changed during state update/);
			await inner;
			expect(await writer.getState(id, "counter")).toBe(1);
			expect(
				await writer.updateState<number>(id, "counter", (value) => expectPresent(value) + 1, {
					idempotencyKey: "update",
				}),
			).toBe(2);
		});
		expect(await store.getState(id, "counter")).toBe(2);
	});

	it.each([false, true])(
		"preserves the first state-and-memo reservation during updater reentry, unchanged: %s",
		async (unchanged) => {
			const { store, id } = await exercise(mode, async (writer, id) => {
				const atomic = expectCapability(writer, "updateStateWithMemo");
				await writer.putState(id, "counter", 0);
				let inner: Promise<unknown> | undefined;
				const update = atomic.updateStateWithMemo(
					id,
					"counter",
					() => {
						inner = atomic.updateStateWithMemo(id, "counter", () => 1, { scopeKey: "once", value: "inner" });
						return unchanged ? undefined : 99;
					},
					{ scopeKey: "once", value: "outer" },
				);
				await expect(update).rejects.toThrow(/changed during state update/);
				await inner;
				expect(await writer.getState(id, "counter")).toBe(1);
				expect(
					await atomic.updateStateWithMemo(
						id,
						"counter",
						() => {
							throw new Error("must not replay");
						},
						{ scopeKey: "once", value: "retry" },
					),
				).toEqual({ value: 1, memo: "inner", created: false });
			});
			expect(await store.getMemo("once")).toBe("inner");
			expect(await store.getState(id, "counter")).toBe(1);
		},
	);

	it("protects state, memo and usage receipts while materializing direct writes", async () => {
		await exercise(mode, async (writer, id) => {
			const inner: Promise<unknown>[] = [];
			function staging<T extends object>(data: T, commit: () => Promise<unknown>) {
				return new Proxy(data, {
					getPrototypeOf(target) {
						inner.push(commit());
						return Reflect.getPrototypeOf(target);
					},
				});
			}
			const once = { idempotencyKey: "once" };
			const state = staging({ n: 99 }, () => writer.putState(id, "counter", { n: 1 }, once));
			const memo = staging({ n: 99 }, () => writer.putMemo("once", { n: 1 }, { ifAbsent: true }));
			const charge = staging(usage, () => writer.recordUsage(id, "tools", "read", usage));
			const writes = [
				writer.putState(id, "counter", state, once),
				writer.putMemo("once", memo, { ifAbsent: true }),
				writer.recordUsage(id, "tools", "read", charge, once),
			];
			const attempts = await Promise.allSettled(writes);
			await Promise.all(inner);
			expect(await writer.getState(id, "counter")).toEqual({ n: 1 });
			expect(await writer.getMemo("once")).toEqual({ n: 1 });
			await writer.recordUsage(id, "tools", "read", usage, once);
			expect((await writer.getUsage(id)).tools.read?.totalTokens).toBe(2);
			expect(attempts.map((a) => a.status)).toEqual(["rejected", "rejected", "rejected"]);
		});
	});

	it.each([false, true])("fences caller code reached while detaching an updater result, memo: %s", async (memo) => {
		await exercise(mode, async (writer, id) => {
			let visits = 0;
			let inner: Promise<void> | undefined;
			const value = new Proxy(
				{ count: 99 },
				{
					getPrototypeOf(target) {
						if (++visits === 1) inner = writer.putState(id, "counter", { count: 1 });
						return Reflect.getPrototypeOf(target);
					},
				},
			);
			const updating = memo
				? expectCapability(writer, "updateStateWithMemo").updateStateWithMemo(id, "counter", () => value, {
						scopeKey: "outer",
						value: true,
					})
				: writer.updateState(id, "counter", () => value, { idempotencyKey: "outer" });
			await expect(updating).rejects.toThrow(/changed during state update/);
			await inner;
			expect(visits).toBe(1);
			expect(await writer.getState(id, "counter")).toEqual({ count: 1 });
			expect(await writer.getMemo("outer")).toBeUndefined();
		});
	});
});

it("releases a queued writer after rejecting a reentrant empty append without replaying its callback", async () => {
	const store = new MemoryConversationStore();
	const { id } = await store.createConversation();
	let queued: Promise<unknown> | undefined;
	let inner: Promise<void> | undefined;
	let calls = 0;
	await store.transaction(async () => {
		queued = store.appendEntries(id, [], {
			usage: { bucket: "tools", key: "charged", usage },
			memo: {
				scopeKey: "receipt",
				makeValue() {
					calls++;
					inner = store.recordUsage(id, "tools", "charged", usage);
					return true;
				},
			},
		});
	});
	await expect(queued).rejects.toThrow(/changed during append/);
	await inner;
	await store.appendEntries(id, [{ kind: "after" }]);
	expect(calls).toBe(1);
	expect((await store.getUsage(id)).tools.charged).toEqual(usage);
	expect(await store.getMemo("receipt")).toBeUndefined();
	expect(await store.latestEntryId(id)).toBe(1);
});

it("rolls back the inner write when an append reentry rejection escapes its transaction", async () => {
	const store = new MemoryConversationStore();
	const { id } = await store.createConversation();
	await expect(
		store.transaction(async ({ store: writer }) => {
			await writer.appendEntries(id, [{ kind: "outer" }], {
				memo: {
					scopeKey: "receipt",
					makeValue() {
						void writer.recordUsage(id, "tools", "charged", usage);
						return true;
					},
				},
			});
		}),
	).rejects.toThrow(/changed during append/);
	expect((await store.getUsage(id)).tools).toEqual({});
	expect(await store.getMemo("receipt")).toBeUndefined();
	expect(await store.latestEntryId(id)).toBeUndefined();
});
