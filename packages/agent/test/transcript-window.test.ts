import { createModels } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import type { NativeWatchHandle } from "@tome/spine/watch";
import { expect, it, vi } from "vitest";
import {
	ConversationTranscript,
	MemoryConversationStore,
	createRuntime,
	conversationId,
	entryId,
	type ConversationView,
	type TranscriptView,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

function saved(id: number) {
	return { id: entryId(id), conversationId: conversationId(1), seq: id, timestamp: id, kind: "note" };
}

function ids(view: TranscriptView) {
	return view.items.flatMap((item) => (item.kind === "entry" ? [item.entry.id] : []));
}

async function fillGaps(transcript: ConversationTranscript, view: TranscriptView) {
	for (;;) {
		const gap = view.items.find((item) => item.kind === "gap");
		if (!gap) return view;
		view = await transcript.fillGap(gap, BACKGROUND_CONTEXT);
	}
}

it("offers the existing snapshot window shape without advancing the exclusive cursor", () => {
	const transcript = new ConversationTranscript(async () => ({ items: [] }), { pageSize: 2 });
	expect(transcript.window).toEqual({ limit: 2 });
	transcript.merge({ entries: [] });
	expect(transcript.window).toEqual({ limit: 2 });
	transcript.merge({ before: entryId(5), entries: [saved(8)] });
	const window = transcript.window;
	expect(window).toEqual({ after: 8, limit: 2 });
	expect(transcript.newest).toBe(8);
	transcript.merge({ before: entryId(3), entries: [] });
	expect(transcript.window).toEqual(window);
	transcript.merge({ before: entryId(12), entries: [] });
	expect(transcript.window).toEqual({ after: 12, limit: 2 });
	expect(window).toEqual({ after: 8, limit: 2 });
});

it("bounds reconnect windows without narrowing the existing loader page-size option", async () => {
	const load = vi.fn(async () => ({ items: [] }));
	const transcript = new ConversationTranscript(load, { pageSize: 10_001 });
	expect(transcript.window).toEqual({ limit: 10_000 });
	transcript.merge({ before: entryId(1), entries: [saved(2)] });
	await transcript.loadEarlier(BACKGROUND_CONTEXT);
	expect(load).toHaveBeenCalledWith({ maxEntryId: 1, order: "descending" }, 10_001, BACKGROUND_CONTEXT);
	expect(new ConversationTranscript(async () => ({ items: [] })).window).toEqual({ limit: 50 });
});

it.each([0, 1.5])("rejects an unusable transcript page size (%s)", (pageSize) => {
	expect(() => new ConversationTranscript(async () => ({ items: [] }), { pageSize })).toThrow(RangeError);
});

it.each(["memory", "sqlite"] as const)(
	"continues bounded %s snapshots across holes and overlapping replies",
	async (kind) => {
		const store = kind === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		try {
			const chat = await runtime.createConversation();
			const other = await runtime.createConversation();
			const transcript = new ConversationTranscript(
				(query, limit, context) => chat.entries(query, limit, undefined, context),
				{ pageSize: 2 },
			);
			const expected = [];
			for (let count = 0; count < 5; count++) {
				const [row] = await store.appendEntries(chat.id, [{ kind: "note" }]);
				if (!row) throw Error("Missing saved entry");
				expected.push(row.id);
				await store.appendEntries(other.id, [{ kind: "other" }]);
			}
			const initial = await chat.snapshot(transcript.window);
			expect(initial.entries.map((row) => row.id)).toEqual(expected.slice(-2));
			expect(initial.hasMore).toBe(false);
			let view = transcript.merge(initial);
			for (let count = 0; count < 5; count++) {
				const [row] = await store.appendEntries(chat.id, [{ kind: "note" }]);
				if (!row) throw Error("Missing saved entry");
				expected.push(row.id);
				await store.appendEntries(other.id, [{ kind: "other" }]);
			}
			const [first, overlap] = await Promise.all([
				chat.snapshot(transcript.window),
				chat.snapshot(transcript.window),
			]);
			expect(first.hasMore).toBe(true);
			expect(first.entries).toHaveLength(2);
			view = transcript.merge(first);
			expect(transcript.merge(overlap)).toBe(view);
			let page = first;
			while (page.hasMore) {
				page = await chat.snapshot(transcript.window);
				expect(page.entries.length).toBeLessThanOrEqual(2);
				view = transcript.merge(page);
			}
			expect(ids(view)).toEqual(expected.slice(3));
			expect(view.items.some((item) => item.kind === "gap")).toBe(false);
			expect(transcript.merge(first)).toBe(view);
			const empty = await chat.snapshot(transcript.window);
			expect(empty.entries).toEqual([]);
			expect(empty.hasMore).toBe(false);
			expect(transcript.merge(empty)).toBe(view);
			while (view.items[0]?.kind === "earlier") view = await transcript.loadEarlier(BACKGROUND_CONTEXT);
			expect(ids(view)).toEqual(expected);
			expect(transcript.window).toEqual({ after: expected.at(-1), limit: 2 });
		} finally {
			await runtime.close();
		}
	},
);

it.each(["memory", "sqlite"] as const)(
	"keeps a %s reconnect watch live when the backlog exceeds its page",
	async (kind) => {
		const store = kind === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		let watch: NativeWatchHandle<ConversationView> | undefined;
		try {
			const chat = await runtime.createConversation();
			const transcript = new ConversationTranscript(
				(query, limit, context) => chat.entries(query, limit, undefined, context),
				{ pageSize: 2 },
			);
			await store.appendEntries(
				chat.id,
				Array.from({ length: 8 }, () => ({ kind: "note" })),
			);
			let view = transcript.merge(await chat.snapshot({ limit: 2 }));
			await store.appendEntries(
				chat.id,
				Array.from({ length: 7 }, () => ({ kind: "offline" })),
			);
			// Keep this explicit so the original pinned-window defect reproduces independently of the accessor.
			watch = await chat.watchView({ after: entryId(8), limit: 2, namespaces: ["notes"], pollIntervalMs: 0 });
			expect(watch.value.entries.map((row) => row.id)).toEqual([9, 10]);
			expect(watch.value.hasMore).toBe(true);
			view = transcript.merge(watch.value);
			const delivered: ConversationView[] = [];
			watch.start(async (call) => {
				if (call.kind !== "value") return;
				delivered.push(call.value);
				view = transcript.merge(call.value);
			});
			await expect.poll(() => ids(view).at(-1), { timeout: 1000 }).toBe(15);
			expect(delivered.every((value) => value.entries.length <= 2)).toBe(true);
			expect(delivered.at(-1)?.hasMore).toBe(false);
			expect(view.items.some((item) => item.kind === "gap")).toBe(true);
			view = await fillGaps(transcript, view);
			expect(ids(view)).toEqual(Array.from({ length: 9 }, (_, index) => index + 7));
			await chat.submit({ type: "write", entry: { kind: "next" } });
			await store.appendEntries(chat.id, [{ kind: "burst" }, { kind: "burst" }]);
			await chat.putState("notes", { text: "current" });
			await expect.poll(() => ids(view).at(-1), { timeout: 1000 }).toBe(18);
			await expect.poll(() => delivered.at(-1)?.state.notes).toEqual({ text: "current" });
			view = await fillGaps(transcript, view);
			expect(ids(view)).toEqual(Array.from({ length: 12 }, (_, index) => index + 7));
			expect(new Set(ids(view)).size).toBe(ids(view).length);
			expect(transcript.window).toEqual({ after: 18, limit: 2 });
		} finally {
			await watch?.stop();
			await runtime.close();
		}
	},
);

it.each(["empty", "anchor"])(
	"recovers coalesced updates from a slow %s watch without losing middle entries",
	async (start) => {
		const store = new MemoryConversationStore();
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		const busy = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		let watch: NativeWatchHandle<ConversationView> | undefined;
		try {
			const chat = await runtime.createConversation();
			if (start === "anchor") await chat.submit({ type: "write", entry: { kind: "initial" } });
			const transcript = new ConversationTranscript(
				(query, limit, context) => chat.entries(query, limit, undefined, context),
				{ pageSize: 2 },
			);
			let view = transcript.merge(await chat.snapshot(transcript.window));
			watch = await chat.watchView({ ...transcript.window, pollIntervalMs: 0 });
			expect(watch.value.entries).toEqual([]);
			view = transcript.merge(watch.value);
			let running = 0;
			const seen: ConversationView[] = [];
			watch.start(async (call) => {
				if (call.kind !== "value") return;
				expect(running++).toBe(0);
				seen.push(call.value);
				view = transcript.merge(call.value);
				if (seen.length === 1) {
					entered.resolve();
					await busy.promise;
				}
				running--;
			});
			await chat.submit({ type: "write", entry: { kind: "first-update" } });
			await entered.promise;
			await store.appendEntries(
				chat.id,
				Array.from({ length: start === "empty" ? 7 : 6 }, () => ({ kind: "burst" })),
			);
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(seen).toHaveLength(1);
			busy.resolve();
			await expect.poll(() => ids(view).at(-1), { timeout: 1000 }).toBe(8);
			expect(seen.every((value) => value.entries.length <= 2)).toBe(true);
			view = await fillGaps(transcript, view);
			expect(ids(view)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
			expect(transcript.window).toEqual({ after: 8, limit: 2 });
		} finally {
			busy.resolve();
			await watch?.stop();
			await runtime.close();
		}
	},
);

it("keeps live tool updates after reconnecting past a full page, including park and retry", async () => {
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
	let watch: NativeWatchHandle<ConversationView> | undefined;
	try {
		const chat = await runtime.createConversation();
		const transcript = new ConversationTranscript(
			(query, limit, context) => chat.entries(query, limit, undefined, context),
			{ pageSize: 2 },
		);
		await store.appendEntries(chat.id, [{ kind: "initial" }]);
		let view = transcript.merge(await chat.snapshot(transcript.window));
		await store.appendEntries(
			chat.id,
			Array.from({ length: 5 }, () => ({ kind: "offline" })),
		);
		watch = await chat.watchView({ ...transcript.window, pollIntervalMs: 0 });
		view = transcript.merge(watch.value);
		let live = watch.value.live;
		watch.start(async (call) => {
			if (call.kind === "value") {
				view = transcript.merge(call.value);
				live = call.value.live;
			}
		});
		await expect.poll(() => ids(view).at(-1)).toBe(6);
		const emit = runtime.stream.publish.bind(runtime.stream);
		const address = { conversationId: chat.id, runId: "tools", callId: "read" };
		emit({ type: "run_start", conversationId: chat.id, runId: address.runId });
		emit({ type: "tool_progress", ...address, output: "late", droppedBytes: 0, droppedLines: 0 });
		await expect.poll(() => live.runId).toBe(address.runId);
		expect(live.tools).toEqual([]);
		emit({ type: "tool_start", ...address, name: "read" });
		await expect.poll(() => live.tools[0]?.status).toBe("running");
		emit({ type: "tool_progress", ...address, output: "first", droppedBytes: 0, droppedLines: 0 });
		await expect.poll(() => live.tools[0]?.output).toBe("first");
		emit({ type: "tool_parked", ...address, kind: "wait" });
		await expect.poll(() => live.tools[0]?.status).toBe("parked");
		emit({ type: "tool_start", ...address, name: "read" });
		await expect.poll(() => live.tools[0]).toEqual({ callId: "read", name: "read", status: "running", output: "" });
		expect(live.tools).toHaveLength(1);
		emit({ type: "tool_end", ...address, name: "read", isError: false });
		await expect.poll(() => live.tools[0]?.status).toBe("done");
		view = await fillGaps(transcript, view);
		expect(ids(view)).toEqual([1, 2, 3, 4, 5, 6]);
	} finally {
		await watch?.stop();
		await runtime.close();
	}
});
