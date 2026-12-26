import { createModels } from "@tome/ai";
import type { ObservationPosition } from "@tome/spine/state";
import { expect, it, vi } from "vitest";
import { ConversationViewSource } from "../src/conversations/conversation-view.ts";
import { entryId } from "../src/conversations/record-ids.ts";
import { createRuntime, MemoryConversationStore } from "../src/index.ts";

it("observes direct commits on the memory store without needing stream events or polling", async () => {
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ models: createModels(), store });
	try {
		const chat = await runtime.createConversation();
		const watch = await chat.watchView({ pollIntervalMs: 0, namespaces: ["progress"] });
		const seen: unknown[] = [];
		watch.start(async (update) => {
			if (update.kind === "value") seen.push(update.value.state.progress);
		});
		await store.putState(chat.id, "progress", "ready");
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(seen).toEqual(["ready"]);
		await watch.stop();
		await store.putState(chat.id, "progress", "completed");
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(seen).toEqual(["ready"]);
	} finally {
		await runtime.close();
	}
});

const position = (revision: number) => ({ cursor: { source: "host", revision }, retainedFrom: 0 });
async function view(check: () => Promise<ObservationPosition>) {
	const runtime = createRuntime({ models: createModels() });
	const chat = await runtime.createConversation();
	const empty = vi.fn(),
		report = vi.fn();
	const read = vi.fn(async () => ({ ...(await chat.snapshot()), state: {} }));
	const source = new ConversationViewSource(chat, () => ({ tools: [] }), read, undefined, empty, check, report);
	vi.useFakeTimers();
	return {
		source,
		read,
		empty,
		report,
		chat,
		async [Symbol.asyncDispose]() {
			source.close();
			vi.useRealTimers();
			await runtime.close();
		},
	};
}

it("rejects invalid history and polling options without leaving a view open", async () => {
	await using f = await view(async () => position(1));
	await expect(f.chat.snapshot({ limit: 0 })).rejects.toThrow(/Snapshot limit/);
	await expect(f.chat.snapshot({ after: entryId(0) })).rejects.toThrow(/after cursor/);
	for (const pollIntervalMs of [-1, Infinity, Number.NaN, 2 ** 31]) {
		await expect(f.source.watch({ pollIntervalMs })).rejects.toThrow(/pollIntervalMs/);
	}
	expect(f.empty).toHaveBeenCalledTimes(4);
	expect(f.read).not.toHaveBeenCalled();
});

it("acquires the snapshot during a cursor outage and resyncs as soon as the cursor returns", async () => {
	const outage = new Error("file busy");
	const cursor = vi.fn(async () => position(1)).mockRejectedValueOnce(outage);
	await using f = await view(cursor);
	const watch = await f.source.watch({ pollIntervalMs: 10 });
	expect(f.report).toHaveBeenCalledWith(outage);
	await vi.advanceTimersByTimeAsync(50);
	expect(f.read).toHaveBeenCalledTimes(2);
	await watch.stop();
	expect(f.empty).toHaveBeenCalledOnce();
});

it.each(["sync", "async"])("releases a stale view after five consecutive %s cursor failures", async (mode) => {
	const outage = new Error("storage closed");
	const cursor = vi.fn(async () => position(1));
	await using f = await view(cursor);
	const watch = await f.source.watch({ pollIntervalMs: 10 });
	cursor.mockImplementation(() => {
		if (mode === "sync") throw outage;
		return Promise.reject(outage);
	});
	await vi.advanceTimersByTimeAsync(40);
	expect(f.empty).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(10);
	expect(f.empty).toHaveBeenCalledOnce();
	expect(await watch.closed).toEqual({ kind: "failed", error: outage });
	await vi.advanceTimersByTimeAsync(50);
	expect(cursor).toHaveBeenCalledTimes(6);
});

it("closes an active subscription on a failed refresh and frees its timer", async () => {
	const cursor = vi.fn(async () => position(1));
	await using f = await view(cursor);
	const watch = await f.source.watch({ pollIntervalMs: 10 });
	const failed = new Error("read aborted");
	f.read.mockRejectedValueOnce(failed);
	cursor.mockResolvedValue(position(2));
	await vi.advanceTimersByTimeAsync(30);
	expect(f.empty).toHaveBeenCalledOnce();
	expect(await watch.closed).toEqual({ kind: "failed", error: failed });
	expect(vi.getTimerCount()).toBe(0);
});
it.each([NaN, Infinity, 2 ** 31])("rejects a polling rate outside the host timer range (%d)", (pollIntervalMs) => {
	expect(() => createRuntime({ models: createModels(), pollIntervalMs })).toThrow(/pollIntervalMs/);
});

it("releases all attached subscriptions even if one store cleanup fails", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const chat = await runtime.createConversation();
		const failure = new Error("connection lost");
		const release = vi.fn(),
			report = vi.fn(),
			detachStore = vi.fn();
		const source = new ConversationViewSource(
			{
				...chat,
				subscribe: () => () => {
					throw failure;
				},
			},
			() => ({ tools: [] }),
			async () => ({ ...(await chat.snapshot()), state: {} }),
			() => detachStore,
			release,
			undefined,
			report,
		);
		const watch = await source.watch();
		expect(await watch.stop()).toEqual({ kind: "failed", error: failure });
		expect(report).toHaveBeenCalledWith(failure);
		expect(detachStore).toHaveBeenCalledOnce();
		expect(release).toHaveBeenCalledOnce();
	} finally {
		await runtime.close();
	}
});

it("keeps the original page cursor while a snapshot is being read", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const chat = await runtime.createConversation();
		for (const kind of ["one", "two", "three"]) await chat.submit({ type: "write", entry: { kind } });
		const [first, last] = (await chat.snapshot()).entries;
		if (!first || !last) throw new Error("missing history");
		const options = { after: first.id, limit: 1 };
		const reading = chat.snapshot(options);
		options.after = last.id;
		options.limit = 2;
		const page = await reading;
		expect(page.before).toBe(first.id);
		expect(page.entries.map((e) => e.kind)).toEqual(["two"]);
		expect(page.hasMore).toBe(true);
	} finally {
		await runtime.close();
	}
});
