import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import type { NativeWatchHandle } from "@tome/kit/watch";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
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

it("rejects a history scan that promises another page without returning a row", async () => {
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ models: createModels(), store });
	try {
		const chat = await runtime.createConversation();
		vi.spyOn(store, "scanEntries").mockResolvedValueOnce({ items: [], next: "again" });
		await expect(chat.snapshot()).rejects.toThrow(/did not advance/);
		expect((await chat.snapshot()).entries).toEqual([]);
	} finally {
		await runtime.close();
	}
});

it("retains the history boundary when a store caps each scan below the requested window", async () => {
	class CappedStore extends MemoryConversationStore {
		override scanEntries(...[query, limit, cursor]: Parameters<MemoryConversationStore["scanEntries"]>) {
			return super.scanEntries(query, Math.min(limit, 2), cursor);
		}
	}
	const store = new CappedStore();
	const runtime = createRuntime({ models: createModels(), store });
	try {
		const chat = await runtime.createConversation();
		await store.appendEntries(
			chat.id,
			Array.from({ length: 7 }, () => ({ kind: "note" })),
		);
		const transcript = new ConversationTranscript(
			(query, limit, context) => chat.entries(query, limit, undefined, context),
			{ pageSize: 4 },
		);
		const watch = await chat.watchView(transcript.window);
		expect(watch.value.before).toBe(3);
		let view = transcript.merge(watch.value);
		expect(ids(view)).toEqual([4, 5, 6, 7]);
		while (view.items[0]?.kind === "earlier") view = await transcript.loadEarlier(BACKGROUND_CONTEXT);
		expect(ids(view)).toEqual([1, 2, 3, 4, 5, 6, 7]);
		await watch.stop();
		const resumed = await chat.snapshot({ after: entryId(2), limit: 4 });
		expect(resumed.entries.map((row) => row.id)).toEqual([3, 4, 5, 6]);
		expect(resumed.hasMore).toBe(true);
	} finally {
		await runtime.close();
	}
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

it.each(["memory", "sqlite"] as const)(
	"anchors a %s view at a saved entry and follows later commits across sparse IDs",
	async (kind) => {
		const runtime = createRuntime({
			models: createModels(),
			...(kind === "sqlite" && { store: await openNodeSqliteStore(":memory:"), ownsStore: true }),
		});
		try {
			const chat = await runtime.createConversation();
			const other = await runtime.createConversation();
			async function write() {
				await runtime.store.appendEntries(other.id, [{ kind: "note" }]);
				await runtime.store.appendEntries(chat.id, [{ kind: "note" }]);
			}
			for (let i = 0; i < 5; i++) await write();
			const open = async (from: number, retain?: number) => {
				const watch = await chat.watchView({
					startAt: entryId(from),
					limit: 4,
					...(retain !== undefined && { retain }),
					pollIntervalMs: 0,
				});
				const read = () => [watch.value.before, watch.value.entries.map((row) => row.id), watch.value.hasMore];
				watch.start(async () => {});
				return { read, close: () => watch.stop() };
			};
			const first = await open(4, 2);
			const missing = await open(7);
			const behind = await open(2, 2);
			const ahead = await open(100, 1);
			expect(first.read()).toEqual([2, [4, 6, 8, 10], false]);
			expect(missing.read()).toEqual([6, [8, 10], false]);
			expect(behind.read()).toEqual([6, [8, 10], false]);
			expect(ahead.read()).toEqual([10, [], false]);
			const bookmark = await chat.watchView({ startAt: entryId(8) });
			expect(bookmark.value.entries.map((row) => row.id)).toEqual([8, 10]);
			await bookmark.stop();
			await expect(chat.watchView({ startAt: entryId(0) })).rejects.toThrow("startAt");
			await write();
			await expect.poll(first.read).toEqual([8, [10, 12], false]);
			await expect.poll(missing.read).toEqual([6, [8, 10, 12], false]);
			await expect.poll(ahead.read).toEqual([10, [12], false]);
			for (const watch of [first, missing, behind, ahead]) await watch.close();
			await expect(chat.watchView({ startAt: entryId(0) })).rejects.toThrow("startAt");
			await expect(
				Reflect.apply(chat.watchView, chat, [{ after: entryId(2), startAt: entryId(4) }]),
			).rejects.toThrow("startAt");
		} finally {
			await runtime.close();
		}
	},
);

it("lets each watch grow to its limit and then retain its chosen number of recent entries", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const chat = await runtime.createConversation();
		const append = (count: number) =>
			runtime.store.appendEntries(
				chat.id,
				Array.from({ length: count }, () => ({ kind: "note" })),
			);
		await append(5);
		const watch = await chat.watchView({ limit: 4, retain: 2, pollIntervalMs: 0 });
		const fixed = await chat.watchView({ limit: 3, pollIntervalMs: 0 });
		let frame = watch.value;
		const visible = () => frame.entries.map((row) => row.id);
		expect(visible()).toEqual([4, 5]);
		expect(frame.before).toBe(3);
		watch.start(async (call) => {
			if (call.kind === "value") frame = call.value;
		});
		fixed.start(async () => {});
		await append(2);
		await expect.poll(visible).toEqual([4, 5, 6, 7]);
		await append(1);
		await expect.poll(visible).toEqual([7, 8]);
		expect(frame.before).toBe(6);
		await append(7);
		await expect.poll(visible).toEqual([14, 15]);
		expect(frame.before).toBe(13);
		await expect.poll(() => fixed.value.entries.map((row) => row.id)).toEqual([13, 14, 15]);
		await Promise.all([watch.stop(), fixed.stop()]);
		const resumed = await chat.watchView({ after: entryId(5), limit: 4, retain: 2, pollIntervalMs: 0 });
		const unread = () => resumed.value.entries.map((row) => row.id);
		expect(unread()).toEqual([6, 7, 8, 9]);
		expect(resumed.value.hasMore).toBe(true);
		resumed.start(async () => {});
		await expect.poll(unread).toEqual([14, 15]);
		expect(resumed.value.before).toBe(13);
		await append(1);
		await expect.poll(unread).toEqual([14, 15, 16]);
		await resumed.stop();
		for (const retain of [0, 1.5, 5, Number.NaN]) {
			await expect(chat.watchView({ limit: 4, retain })).rejects.toThrow(RangeError);
		}
	} finally {
		await runtime.close();
	}
});

it.each(["memory", "sqlite"] as const)(
	"restores a %s transcript after disconnecting during a streamed reply and compacting offline",
	async (kind) => {
		const models = createModels();
		const source = fauxProvider({ tokenSize: { min: 1, max: 1 } });
		models.setProvider(source.provider);
		const model = source.getModel();
		source.setResponses(
			["Before", "A streamed reply", "Offline", "Summary"].map((text) => fauxAssistantMessage(text)),
		);
		const store = kind === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models, store, ownsStore: true });
		try {
			const chat = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, compaction: { keepRecentTokens: 1 } },
			});
			await chat.prompt("Start");
			const transcript = new ConversationTranscript(
				(query, limit, context) => chat.entries(query, limit, undefined, context),
				{ pageSize: 1 },
			);
			const initial = await chat.watchView(transcript.window);
			let view = transcript.merge(initial.value);
			const anchor = expectPresent(view.items.at(-1));
			const disconnect = chat.subscribe((update) => {
				if (update.type === "assistant_event" && update.event.type === "text_delta") {
					disconnect();
					void initial.stop();
				}
			});
			initial.start(async (call) => {
				if (call.kind === "value") view = transcript.merge(call.value);
			});
			const reply = await chat.prompt("Stream this");
			expect(await initial.closed).toMatchObject({ kind: "stopped" });
			expect(ids(view)).not.toContain(reply.answerEntryId);
			await chat.prompt("Continue");
			await expect(chat.compact()).resolves.toMatchObject({ value: { status: "compacted" } });
			const resumed = await chat.watchView(transcript.window);
			expect(resumed.value.live.generation).toBeUndefined();
			view = transcript.merge(resumed.value);
			resumed.start(async (call) => {
				if (call.kind === "value") view = transcript.merge(call.value);
			});
			await expect.poll(() => view.items.some((row) => row.kind === "gap")).toBe(true);
			view = await fillGaps(transcript, view);
			while (view.items[0]?.kind === "earlier") view = await transcript.loadEarlier(BACKGROUND_CONTEXT);
			expect(ids(view)).toEqual((await chat.entries({ order: "ascending" })).items.map((row) => row.id));
			expect(ids(view)).toContain(reply.answerEntryId);
			expect(view.items.includes(anchor)).toBe(true);
			await resumed.stop();
		} finally {
			await runtime.close();
		}
	},
);

it("keeps the original view live after a second watch asks for an invalid tail", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const chat = await runtime.createConversation();
		await expect(chat.watchView({ retain: 0 })).rejects.toThrow("retain");
		const watch = await chat.watchView({ retain: 2, pollIntervalMs: 0 });
		try {
			expect(watch.value.entries).toEqual([]);
			watch.start(async () => {});
			await expect(chat.watchView({ retain: 51 })).rejects.toThrow("retain");
			await runtime.store.appendEntries(chat.id, [{ kind: "first" }]);
			await expect.poll(() => watch.value.entries.map((e) => e.kind)).toEqual(["first"]);
			await runtime.store.appendEntries(chat.id, [{ kind: "second" }]);
			await expect.poll(() => watch.value.entries.map((e) => e.kind)).toEqual(["first", "second"]);
			expect(watch.value.before).toBeUndefined();
		} finally {
			await watch.stop();
		}
	} finally {
		await runtime.close();
	}
});
