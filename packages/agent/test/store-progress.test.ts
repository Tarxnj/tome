import { saveStreamProgress } from "../src/store/stream-checkpoints.ts";
import { MemoryConversationStore } from "../src/index.ts";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import type { SignalSubscription } from "@tome/core/engine";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stores, type TestStore } from "./fixtures/conversation-stores.ts";

const draft = {
	kind: "tool" as const,
	stepKey: "fetch",
	toolName: "fetch",
	callId: "1",
	output: "ready",
	droppedBytes: 0,
	droppedLines: 0,
};

describe.each(stores)("$name progress and signals", ({ open }) => {
	let store: TestStore;
	beforeEach(async () => {
		store = await open();
	});
	afterEach(async () => {
		await store.close();
	});

	it("advances an observer past each committed draft and preserves its snapshot on rollback", async () => {
		const { id } = await store.createConversation();
		const source = store.observationSource(async (reader) => reader.listProgress?.(id));
		const read = () => source.read(BACKGROUND_CONTEXT);
		const start = await read();
		await store.putProgress(id, "run", "part", draft);
		const first = await read();
		expect.soft(first.cursor.revision).toBeGreaterThan(start.cursor.revision);
		expect(first.value).toMatchObject([{ payload: draft }]);
		await expect(
			store.transaction(async ({ store: tx }) => {
				await tx.deleteProgress?.(id, "run");
				throw new Error("rollback");
			}),
		).rejects.toThrow("rollback");
		expect(await read()).toEqual(first);
		await store.transaction(async ({ store: tx }) => {
			await tx.putProgress?.(id, "run", "part", { ...draft, output: "saved" });
		});
		const second = await read();
		expect.soft(second.cursor.revision).toBeGreaterThan(first.cursor.revision);
		expect(second.value).toMatchObject([{ payload: { output: "saved" } }]);
		await store.deleteProgress(id, "run");
		const deleted = await read();
		expect.soft(deleted.cursor.revision).toBeGreaterThan(second.cursor.revision);
		expect(deleted.value).toEqual([]);
	});

	it("keeps the readable draft after invalid writes", async () => {
		const { id } = await store.createConversation();
		await store.putProgress(id, "run", "part", draft, { now: 1 });
		await expect
			.soft(store.putProgress(id, "run", "part", { ...draft, droppedBytes: -1 }))
			.rejects.toThrow(TypeError);
		await expect.soft(store.putProgress(id, "run", "part", draft, { now: Number.NaN })).rejects.toThrow(TypeError);
		await expect.soft(store.getProgress(id, "run", "part")).resolves.toMatchObject({ payload: draft, updatedAt: 1 });
	});

	it("breaks timestamp ties by key then run, using Unicode code point order", async () => {
		const { id } = await store.createConversation();
		const keys = ["\ue000", "\u{10000}"];
		for (const key of keys.toReversed()) {
			await store.putState(id, key, 1);
			for (const runId of ["z", "a"]) await store.putProgress(id, runId, key, draft, { now: 7 });
		}
		expect.soft(await store.listStateNamespaces(id)).toEqual(keys);
		const rows = await store.listProgress(id);
		expect.soft(rows.map(({ key, runId }) => [key, runId])).toEqual(
			keys.flatMap((key) => [
				[key, "a"],
				[key, "z"],
			]),
		);
		expect((await store.listProgress(id, { runId: "z" })).map((row) => row.key)).toEqual(keys);
	});

	it("validates empty and sparse subscriptions before consuming or recording a delivery", async () => {
		const target = { signal: "notify", key: "1" };
		await store.saveSignal("run", target.signal, target.key, true);
		await expect.soft(store.consumeSignal("\ud800", [])).rejects.toThrow(TypeError);
		const targets = new Array<SignalSubscription>(2);
		targets[0] = target;
		await expect.soft(store.consumeSignal("run", targets)).rejects.toThrow(TypeError);
		expect.soft(await store.consumeSignal("run", [target])).toEqual({ kind: "signal", ...target, value: true });
	});

	it("replays a consumer's receipt ahead of new deliveries and preserves subscription priority", async () => {
		const first = { signal: "ready", key: "新" };
		const second = { signal: "ready", key: "a" };
		const third = { signal: "ready", key: "old" };
		const consumer = { consumerKey: "worker" };
		await store.saveSignal("run", third.signal, third.key, false);
		const original = await store.consumeSignal("run", [third], consumer);
		expect(original).toEqual({ kind: "signal", ...third, value: false });
		await store.saveSignal("run", second.signal, second.key, "second");
		await store.saveSignal("run", first.signal, first.key, "first");
		const targets = [first, second, third];
		expect(await store.consumeSignal("run", targets, consumer)).toEqual(original);
		expect(await store.consumeSignal("run", targets)).toMatchObject({ value: "first" });
		expect(await store.consumeSignal("run", targets)).toMatchObject({ value: "second" });
		expect(await store.consumeSignal("run", targets)).toBeUndefined();
	});

	it("rejects invalid signal data before writing a delivery", async () => {
		const payload = Object.defineProperty({ valid: 1 }, "missing", { value: undefined, enumerable: true });
		await expect.soft(store.saveSignal("run", "ready", "a", payload)).rejects.toThrow(TypeError);
		expect(await store.saveSignal("run", "ready", "a", true)).toBe("delivered");
	});

	it("refuses notification addresses that cannot be delivered", async () => {
		const { id } = await store.createConversation();
		const target = { runId: "listener", signal: "done", key: "1" };
		for (const field of ["runId", "key", "signal"]) {
			const notify = { ...target, [field]: "\ud800" };
			await expect
				.soft(
					store.admitSubmission(
						id,
						{ type: "input", content: "undeliverable", notify },
						{ now: 1, runIdFactory: () => "run" },
					),
				)
				.rejects.toThrow(TypeError);
		}
		let callbacks = 0;
		await expect(
			store.admitSubmissionWithState(
				id,
				{ type: "input", content: "invalid", notify: { ...target, key: "\0" } },
				{ now: 1, runIdFactory: () => "unreachable" },
				async () => {
					callbacks++;
				},
			),
		).rejects.toThrow(TypeError);
		expect(callbacks).toBe(0);
		expect(await store.getActiveRun(id)).toBeUndefined();
	});
});

it("separates drafts with the same run key and reports unavailable checkpoint storage", async () => {
	const store = new MemoryConversationStore();
	try {
		const a = await store.createConversation(),
			b = await store.createConversation();
		await store.putProgress(a.id, "run", "first", draft);
		await store.putProgress(b.id, "run", "first", { ...draft, output: "separate" });
		expect(await store.listProgress(a.id)).toMatchObject([{ payload: draft }]);
		Object.defineProperty(store, "putProgress", { value: undefined });
		await expect(saveStreamProgress(store, b.id, "run", "second", draft)).rejects.toThrow(
			/does not support streaming/,
		);
		expect(await store.listProgress(b.id)).toMatchObject([{ payload: { output: "separate" } }]);
	} finally {
		await store.close();
	}
});

it("does not treat a malformed subscription list as an empty list", async () => {
	const store = new MemoryConversationStore();
	try {
		await expect(Reflect.apply(store.consumeSignal, store, ["run", {}])).rejects.toThrow(
			/Invalid signal subscriptions/,
		);
	} finally {
		await store.close();
	}
});
