import { createDocuments, defineDocument, openDeferredDocument } from "@tome/agent/documents";
import type { ConversationStore } from "@tome/agent/store";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";

const counter = defineDocument({
	name: "progress",
	scope: "conversation",
	history: "latest",
	forkPolicy: "initial",
	schema: Type.Object({ count: Type.Integer() }),
	initial: () => ({ count: 0 }),
});

async function createProgress(store: ConversationStore) {
	const { id } = await store.createConversation();
	const docs = createDocuments(store);
	return { docs, handle: await docs.create(counter, { conversationId: id }) };
}

export function deferredDocumentCases(withStore: (run: (store: ConversationStore) => Promise<void>) => Promise<void>) {
	it("retains only the last saved progress value without losing a pending edit", () =>
		withStore(async (store) => {
			const { docs, handle } = await createProgress(store);
			const reader = store.documents;
			if (!reader) throw new Error("The test store must support documents");
			const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
			const before = await docs.snapshot(handle);
			writer.write({ count: 1 });
			await writer.flush();
			const first = await docs.snapshot(handle);
			writer.write({ count: 2 });
			expect(await reader.snapshot(handle.identity, { atSequence: first.sequence })).toMatchObject({
				value: { count: 1 },
			});
			await writer.close();
			for (const atSequence of [before.sequence, first.sequence]) {
				expect(await reader.snapshot(handle.identity, { atSequence })).toBeUndefined();
			}
			expect(await docs.read(handle)).toEqual({ count: 2 });
		}));
	it("keeps a retired rewindable version when a new progress writer reuses its address", () =>
		withStore(async (store) => {
			const { id: conversationId } = await store.createConversation();
			const docs = createDocuments(store);
			const note = await docs.create(
				defineDocument({ ...counter, history: "rewindable" }),
				{ conversationId },
				{ count: 42 },
			);
			const { sequence } = await docs.snapshot(note);
			await docs.retire(note);
			const progress = await docs.create(counter, { conversationId });
			await docs.write(progress, { count: 3 });
			expect(await store.documents?.snapshot(note.identity, { atSequence: sequence })).toMatchObject({
				value: { count: 42 },
			});
			expect(await docs.read(progress)).toEqual({ count: 3 });
		}));
	it("delivers each edit once in order when an observer writes again", () =>
		withStore(async (store) => {
			const { docs, handle } = await createProgress(store);
			const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
			const seen: number[] = [];
			writer.subscribe((value) => {
				if (value.count === 1) writer.write({ count: 2 });
				value.count = -1;
			});
			writer.subscribe(({ count }) => seen.push(count));
			writer.write({ count: 1 });
			expect(seen).toEqual([1, 2]);
			expect(writer.read()).toEqual({ count: 2 });
			await writer.close();
			expect(await docs.read(handle)).toEqual({ count: 2 });
		}));
	it("cancels an obsolete writer's timer when a new saved revision takes over", () =>
		withStore(async (store) => {
			const { docs, handle } = await createProgress(store);
			const old = await openDeferredDocument(store, handle, { withinMs: 200 });
			vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
			try {
				old.write({ count: 1 });
				await docs.write(handle, { count: 2 });
				const fresh = await openDeferredDocument(store, handle, { withinMs: Infinity });
				fresh.write({ count: 3 });
				await expect(old.close()).rejects.toThrow("changed");
				await vi.advanceTimersByTimeAsync(250);
				expect(await docs.read(handle)).toEqual({ count: 2 });
				expect(await docs.readLive(handle)).toEqual({ value: { count: 3 }, pending: true });
				await fresh.close();
				expect(await docs.read(handle)).toEqual({ count: 3 });
			} finally {
				vi.useRealTimers();
			}
		}));
}
