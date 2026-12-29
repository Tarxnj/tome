import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { describe, expect, it, vi } from "vitest";
import { conversationId, entryId } from "../src/conversations/record-ids.ts";
import { ConversationTranscript, type TranscriptView } from "../src/conversations/transcript.ts";

function entry(seq: number) {
	return { id: entryId(seq), conversationId: conversationId(1), seq, timestamp: seq, kind: "message" };
}

function gap(view: TranscriptView) {
	const found = view.items.find((item) => item.kind === "gap");
	if (!found) throw new Error("Expected a gap");
	return found;
}

describe("ConversationTranscript reconnects", () => {
	it("distinguishes an unattached transcript from a chat that has no earlier entries", async () => {
		const load = vi.fn(async () => ({ items: [] }));
		const history = new ConversationTranscript(load);
		expect(history.newest).toBeUndefined();
		await expect(history.loadEarlier(BACKGROUND_CONTEXT)).rejects.toThrow(/merge a snapshot/);
		await expect(
			history.fillGap({ kind: "gap", after: entryId(1), upTo: entryId(3) }, BACKGROUND_CONTEXT),
		).rejects.toThrow(/merge a snapshot/);
		const empty = history.merge({ entries: [] });
		expect(history.newest).toBeUndefined();
		expect(await history.loadEarlier(BACKGROUND_CONTEXT)).toBe(empty);
		const page = history.merge({ entries: [entry(1)] });
		expect(history.newest).toBe(1);
		expect(await history.loadEarlier(BACKGROUND_CONTEXT)).toBe(page);
		expect(load).not.toHaveBeenCalled();
	});

	it("ignores empty replies from older cursors and retains unchanged rows", () => {
		const history = new ConversationTranscript(async () => ({ items: [] }));
		const snapshot = { before: entryId(5), entries: [entry(8)] };
		const first = history.merge(snapshot);
		expect(history.merge({ before: entryId(2), entries: [] }).items).toEqual(first.items);
		expect(history.merge(snapshot).items).toBe(first.items);
		expect(history.newest).toBe(8);
	});

	it("keeps sparse gap labels stable while loading only unresolved IDs", async () => {
		const load = vi.fn(async () => ({ items: [] }));
		const history = new ConversationTranscript(load);
		history.merge({ entries: [entry(3)] });
		const missing = gap(history.merge({ before: entryId(5), entries: [entry(9)] }));
		expect(missing).toEqual({ kind: "gap", after: 3, upTo: 9 });
		const tail = history.merge({ before: entryId(12), entries: [] });
		const next = history.merge({ before: entryId(12), entries: [entry(14)] });
		expect(next.items.at(-2)).toBe(tail.items.at(-1));
		expect(gap(next)).toBe(missing);
		await history.fillGap(missing, BACKGROUND_CONTEXT);
		expect(load).toHaveBeenCalledWith({ minEntryId: 4, maxEntryId: 5, order: "ascending" }, 50, BACKGROUND_CONTEXT);
	});

	it("keeps the rendered view when a wider scan rules out only unused IDs", async () => {
		const load = vi.fn(async () => ({ items: [entry(4)] }));
		const history = new ConversationTranscript(load);
		history.merge({ entries: [entry(2)] });
		const first = history.merge({ before: entryId(8), entries: [entry(10)] });
		expect(history.merge({ before: entryId(4), entries: [entry(10)] })).toBe(first);
		const filled = await history.fillGap(gap(first), BACKGROUND_CONTEXT);
		expect(load).toHaveBeenCalledWith({ minEntryId: 3, maxEntryId: 4, order: "ascending" }, 50, BACKGROUND_CONTEXT);
		expect(filled.items.map((item) => item.kind === "entry" && item.entry.id)).toEqual([2, 4, 10]);
	});

	it("keeps existing entry objects across a larger overlapping snapshot", () => {
		const history = new ConversationTranscript(async () => ({ items: [] }));
		const first = history.merge({ before: entryId(2), entries: [entry(3), entry(5)] });
		const larger = history.merge({ entries: [entry(2), entry(3), entry(5), entry(10)] });
		expect(larger.items[1]).toBe(first.items[1]);
		expect(larger.items[2]).toBe(first.items[2]);
	});

	it("widens a missing tail once, sharing an in-flight page even when a later reply extends it", async () => {
		const load = vi.fn(async () => ({ items: [entry(2)] }));
		const history = new ConversationTranscript(load);
		const first = history.merge({ entries: [entry(1)] });
		const missing = gap(history.merge({ before: entryId(2), entries: [] }));
		const pending = history.fillGap(missing, BACKGROUND_CONTEXT);
		const wider = history.merge({ before: entryId(5), entries: [] });
		expect(wider.items.filter((item) => item.kind === "gap")).toEqual([{ kind: "gap", after: 1, upTo: 6 }]);
		expect(history.fillGap(gap(wider), BACKGROUND_CONTEXT)).toBe(pending);
		const next = await pending;
		expect(gap(next)).toEqual({ kind: "gap", after: 2, upTo: 6 });
		expect(await history.fillGap(missing, BACKGROUND_CONTEXT)).toEqual(next);
		expect(load).toHaveBeenCalledTimes(1);
		expect(first.items).toEqual([{ kind: "entry", entry: entry(1) }]);
	});

	it("does not fetch a different gap for an obsolete button", async () => {
		const load = vi.fn(async () => ({ items: [] }));
		const history = new ConversationTranscript(load);
		history.merge({ entries: [entry(1)] });
		const missing = gap(history.merge({ before: entryId(2), entries: [] }));
		history.merge({ before: entryId(1), entries: [entry(2)] });
		const next = history.merge({ before: entryId(4), entries: [entry(5)] });
		expect(await history.fillGap(missing, BACKGROUND_CONTEXT)).toEqual(next);
		expect(load).not.toHaveBeenCalled();
	});

	it("coalesces ranges received out of order and retries a failed page", async () => {
		const load = vi.fn(async () => ({ items: [entry(3), entry(6)] })).mockRejectedValueOnce(new Error("offline"));
		const history = new ConversationTranscript(load);
		history.merge({ before: entryId(4), entries: [entry(5)] });
		history.merge({ entries: [entry(1), entry(2)] });
		const middle = gap(history.merge({ before: entryId(6), entries: [entry(7)] }));
		await expect(history.fillGap(middle, BACKGROUND_CONTEXT)).rejects.toThrow("offline");
		load.mockResolvedValueOnce({ items: [entry(3)] });
		const pending = history.fillGap(middle, BACKGROUND_CONTEXT);
		history.merge({ before: entryId(2), entries: [entry(3), entry(5), entry(6)] });
		const result = await pending;
		expect(result.items.map((row) => row.kind === "entry" && row.entry.id)).toEqual([1, 2, 3, 5, 6, 7]);
	});
});

it.each(["earlier", "gap"])("keeps %s history retryable after an empty page with a continuation", async (edge) => {
	const load = vi
		.fn(async (): Promise<{ items: ReturnType<typeof entry>[]; next?: string }> => ({ items: [entry(2)] }))
		.mockResolvedValueOnce({ items: [], next: "continued" });
	const history = new ConversationTranscript(load);
	if (edge === "gap") history.merge({ entries: [entry(1)] });
	const view = history.merge({ before: entryId(2), entries: [entry(3)] });
	const request = () =>
		edge === "gap" ? history.fillGap(gap(view), BACKGROUND_CONTEXT) : history.loadEarlier(BACKGROUND_CONTEXT);
	await expect(request()).rejects.toThrow(/empty page/);
	const restored = await request();
	expect(restored.items).toContainEqual({ kind: "entry", entry: entry(2) });
	expect(load).toHaveBeenCalledTimes(2);
});

it("follows a continuation through multiple earlier pages", async () => {
	const history = new ConversationTranscript(async ({ maxEntryId }) =>
		maxEntryId === 3 ? { items: [entry(3), entry(2)], next: "one left" } : { items: [entry(1)] },
	);
	history.merge({ before: entryId(3), entries: [entry(4)] });
	const read = async () =>
		(await history.loadEarlier(BACKGROUND_CONTEXT)).items.map((row) =>
			row.kind === "entry" ? row.entry.id : row.kind,
		);
	expect(await read()).toEqual(["earlier", 2, 3, 4]);
	expect(await read()).toEqual([1, 2, 3, 4]);
});
