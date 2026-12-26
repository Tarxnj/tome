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
