import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stores, type TestStore } from "./fixtures/conversation-stores.ts";
import { expectPresent } from "../../../test/expect-present.ts";

type Value = { nested: { count: number } };
const original = { nested: { count: 1 } };

describe.each(stores)("$name state ownership", ({ open }) => {
	let store: TestStore;
	beforeAll(async () => {
		store = await open();
	});
	afterAll(async () => {
		await store.close();
	});

	it("keeps the committed value and retry receipt when an updater mutates its argument but skips the write", async () => {
		const { id } = await store.createConversation();
		await store.putState(id, "one", original);
		const discard = (value: Value | undefined) => {
			expectPresent(value).nested.count = 2;
			return undefined;
		};
		const retry = { idempotencyKey: "skip" };
		const skipped = await store.updateState(id, "one", discard, retry);
		expect.soft(skipped).toEqual(original);
		expectPresent(skipped).nested.count = 3;
		const claim = await store.updateStateWithMemo(id, "one", discard, { scopeKey: "skip-memo", value: true });
		expect.soft(claim).toEqual({ value: original, memo: true, created: true });
		expect(await store.getState(id, "one")).toEqual(original);
		await store.putState(id, "one", { nested: { count: 4 } });
		expect(
			await store.updateState(
				id,
				"one",
				() => {
					throw new Error("duplicate updater");
				},
				retry,
			),
		).toEqual(original);
	});

	it("detaches the value returned by the updater before a storage await", async () => {
		const { id } = await store.createConversation();
		const propose = () => {
			const value = structuredClone(original);
			queueMicrotask(() => {
				value.nested.count = 9;
			});
			return value;
		};
		const retry = { idempotencyKey: "propose" };
		expect.soft(await store.updateState(id, "one", propose, retry)).toEqual(original);
		expect.soft(await store.updateState(id, "one", propose, retry)).toEqual(original);
		expect.soft(await store.getState(id, "one")).toEqual(original);
		const claim = await store.updateStateWithMemo(id, "two", propose, { scopeKey: "proposal", value: true });
		expect.soft(claim.value).toEqual(original);
		expect(await store.getState(id, "two")).toEqual(original);
	});

	it("rejects unrepresentable owners and initial namespaces before allocation or ownership lookup", async () => {
		const invalid = "\ud800";
		const replacement = "\ufffd";
		const { id } = await store.createConversation({ ownerRunId: replacement });
		const entry = expectPresent((await store.appendEntries(id, [{ kind: "marker" }]))[0]);
		await expect.soft(store.listOwnedConversations(invalid)).rejects.toThrow(TypeError);
		await expect.soft(store.createConversation({ ownerRunId: invalid })).rejects.toThrow(TypeError);
		await expect.soft(store.forkConversation(id, entry.id, { ownerRunId: invalid })).rejects.toThrow(TypeError);
		await expect
			.soft(
				store.createConversation({ idempotencyKey: "namespace", initialState: [{ namespace: invalid, value: 1 }] }),
			)
			.rejects.toThrow(TypeError);
		const retried = await store.createConversation({
			idempotencyKey: "namespace",
			initialState: [{ namespace: replacement, value: 2 }],
		});
		expect.soft(await store.getState(retried.id, replacement)).toBe(2);
		expect((await store.listOwnedConversations(replacement)).items.map((record) => record.id)).toEqual([id]);
	});

	it("uses the final value for duplicate initial namespaces within one transaction", async () => {
		const root = await store.transaction(({ store: tx }) =>
			tx.createConversation({
				initialState: [
					{ namespace: "x", value: 1 },
					{ namespace: "x", value: 2 },
				],
			}),
		);
		expect(await store.getState(root.id, "x")).toBe(2);
	});

	it("does not expose an overwritten draft when a later version is discarded", async () => {
		const { id } = await store.createConversation();
		const entry = await store.transaction(async ({ store: tx }) => {
			await tx.putState(id, "one", "uncommitted", { forkPolicy: "asOf" });
			await tx.putState(id, "one", "committed", { forkPolicy: "initial" });
			return expectPresent((await tx.appendEntries(id, [{ kind: "marker" }]))[0]);
		});
		expect(await store.getState(id, "one")).toBe("committed");
		await store.putState(id, "one", "latest", { forkPolicy: "initial" });
		expect.soft(await store.getState(id, "one", { atEntryId: entry.id })).toBeUndefined();
		await store.putState(id, "one", "current", { forkPolicy: "asOf" });
		const child = await store.forkConversation(id, entry.id);
		expect(await store.getState(child.id, "one")).toBeUndefined();
	});
});

describe.each(stores)("$name nested state handles", ({ open }) => {
	it("expires borrowed state access when a nested admission or read ends", async () => {
		const store = await open();
		try {
			const { id } = await store.createConversation();
			await store.transaction(async ({ store: tx }) => {
				let lateWrite: (() => Promise<void>) | undefined;
				let lateRead: (() => Promise<unknown>) | undefined;
				if (!tx.admitSubmissionWithState || !tx.readTransaction) throw new Error("Missing state access");
				await tx.admitSubmissionWithState(
					id,
					{ type: "input", content: "request" },
					{ now: 1, runIdFactory: () => "run" },
					async (state) => {
						await state.putState(id, "owned", true);
						lateWrite = () => state.putState(id, "late", true);
					},
				);
				await tx.readTransaction(async (reader) => {
					expect(await reader.getState(id, "owned")).toBe(true);
					lateRead = () => reader.getState(id, "late");
				});
				await expect.soft(expectPresent(lateWrite)()).rejects.toThrow();
				await expect.soft(expectPresent(lateRead)()).rejects.toThrow();
			});
			expect.soft(await store.getState(id, "owned")).toBe(true);
			expect(await store.getState(id, "late")).toBeUndefined();
		} finally {
			await store.close();
		}
	});
});
