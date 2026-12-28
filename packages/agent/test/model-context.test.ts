import { fauxAssistantMessage } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import {
	ContextCache,
	entryId,
	MemoryConversationStore,
	planSystemEntries,
	readContext,
	replaySections,
	SystemEntry,
	type EntryDraft,
} from "../src/index.ts";
import { stores } from "./fixtures/conversation-stores.ts";

function user(content: string): EntryDraft {
	return { kind: "user", model: [{ role: "user", content, timestamp: 0 }] };
}

it("never reuses a conversation from another store with matching IDs", async () => {
	const cache = new ContextCache();
	const a = new MemoryConversationStore(),
		b = new MemoryConversationStore();
	try {
		const one = await a.createConversation(),
			two = await b.createConversation();
		await a.appendEntries(one.id, [user("private")]);
		await b.appendEntries(two.id, [user("public")]);
		expect(one.id).toBe(two.id);
		await readContext(a, one.id, { cache });
		expect(await readContext(b, two.id, { cache })).toEqual(await readContext(b, two.id));
		expect(await readContext(a, one.id, { cache })).toEqual(await readContext(a, one.id));
	} finally {
		await a.close();
		await b.close();
	}
});

it("evicts the least recently read context and supports disabling the cache", async () => {
	const store = new MemoryConversationStore();
	try {
		const cache = new ContextCache(2);
		const disabled = new ContextCache(0);
		const make = async () => {
			const chat = await store.createConversation();
			await store.appendEntries(chat.id, [user("message")]);
			await readContext(store, chat.id, { cache });
			return chat.id;
		};
		const a = await make(),
			b = await make();
		await readContext(store, a, { cache });
		const c = await make();
		expect(cache.get(a)).toBeDefined();
		expect(cache.get(b)).toBeUndefined();
		expect(cache.get(c)).toBeDefined();
		await readContext(store, c, { cache: disabled });
		expect(disabled.get(c)).toBeUndefined();
	} finally {
		await store.close();
	}
});
it.each([-1, 0.5, NaN, Infinity])("rejects an invalid context cache size %s", (size) => {
	expect(() => new ContextCache(size)).toThrow(RangeError);
});

for (const factory of stores) {
	describe(factory.name, () => {
		it("respects a forward context boundary through incremental reads, replacement and history", async () => {
			const store = await factory.open();
			const cache = new ContextCache();
			try {
				const { id } = await store.createConversation();
				const marker = expectPresent((await store.appendEntries(id, [{ ...user("head"), head: entryId(4) }]))[0]);
				await readContext(store, id, { cache });
				await store.appendEntries(id, [user("hidden"), user("also hidden")]);
				expect(await readContext(store, id, { cache })).toEqual(await readContext(store, id));
				const visible = expectPresent((await store.appendEntries(id, [user("visible")]))[0]);
				expect(await readContext(store, id, { cache })).toEqual(await readContext(store, id));
				const edited: EntryDraft = {
					kind: "edit",
					edits: [
						{
							target: visible.id,
							action: "replace",
							messages: [{ role: "user", content: "changed", timestamp: 3 }],
						},
					],
				};
				await store.appendEntries(id, [edited]);
				expect(await readContext(store, id, { cache })).toEqual(await readContext(store, id));
				expect(await readContext(store, id, { at: visible.id, cache })).toEqual(
					await readContext(store, id, { at: visible.id }),
				);
				expect(cache.get(id)?.bounds.tail).toBeGreaterThan(visible.id);
				expect(await readContext(store, id, { at: marker.id, cache })).toEqual(
					await readContext(store, id, { at: marker.id }),
				);
				await expect(readContext(store, id, { at: entryId(900), cache })).rejects.toMatchObject({
					name: "EntryNotVisible",
				});
			} finally {
				await store.close();
			}
		});
	});
}

it("replays section reordering and literal keys, including prototype names", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const cache = new ContextCache();
		const apply = async (desired: Map<string, string>) => {
			const view = await readContext(store, id, { cache });
			const drafts = planSystemEntries(view, desired, [], 0);
			await store.appendEntries(
				id,
				drafts.map((draft) => ({ ...draft, kind: SystemEntry.kind })),
			);
			const next = await readContext(store, id, { cache });
			expect([...replaySections(next.messages)]).toEqual([...desired]);
			expect(planSystemEntries(next, desired, [], 1)).toEqual([]);
		};
		await apply(
			new Map([
				["a", "one"],
				["b", "two"],
			]),
		);
		await apply(
			new Map([
				["b", "two"],
				["a", "one"],
			]),
		);
		await apply(
			new Map([
				["b", "two"],
				["__proto__", "important"],
			]),
		);
		await apply(new Map([["__proto__", "changed"]]));
		await apply(new Map());
	} finally {
		await store.close();
	}
});

it("rebuilds an edited system contribution and omits a pre-cut system entry from the next baseline", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const cache = new ContextCache();
		const first = expectPresent((await store.appendEntries(id, [user("start")]))[0]);
		await readContext(store, id, { cache });
		const system = { role: "system", content: "", timestamp: 1, sections: { task: "changed" } } as const;
		await store.appendEntries(id, [
			{ kind: "rewrite", edits: [{ target: first.id, action: "replace", messages: [system] }] },
		]);
		const edited = await readContext(store, id, { cache });
		expect(edited.messages).toEqual([system]);
		const original = expectPresent((await store.appendEntries(id, [{ kind: SystemEntry.kind, model: [system] }]))[0]);
		await store.appendEntries(id, [{ kind: "cut", head: original.id }]);
		const view = await readContext(store, id, { cache });
		const drafts = planSystemEntries(view, new Map([["task", "new"]]), [], 2);
		expect(drafts).toMatchObject([{ edits: [{ target: original.id, action: "omit" }] }]);
	} finally {
		await store.close();
	}
});

it("does not reuse a cached range bound to another conversation in the same store", async () => {
	const store = new MemoryConversationStore();
	try {
		const cache = new ContextCache();
		const a = await store.createConversation();
		const b = await store.createConversation();
		await store.appendEntries(a.id, [user("private")]);
		await store.appendEntries(b.id, [user("public")]);
		await readContext(store, a.id, { cache });
		cache.set(b.id, expectPresent(cache.get(a.id)));
		expect(await readContext(store, b.id, { cache })).toEqual(await readContext(store, b.id));
	} finally {
		await store.close();
	}
});

it("replays numeric untagged keys in the desired order without rewriting them every turn", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const desired = new Map([
			["first", "x"],
			["3", "y"],
			["1", "z"],
		]);
		const apply = async () => {
			const view = await readContext(store, id);
			const drafts = planSystemEntries(view, desired, [], 1);
			await store.appendEntries(
				id,
				drafts.map((body) => ({ kind: SystemEntry.kind, ...body })),
			);
			const updated = await readContext(store, id);
			expect([...replaySections(updated.messages)]).toEqual([...desired]);
			expect(planSystemEntries(updated, desired, [], 2)).toEqual([]);
		};
		await apply();
		await store.appendEntries(id, [{ kind: "cut", head: "self" }]);
		await apply();
	} finally {
		await store.close();
	}
});

it("keeps a later instruction behind an assistant reply when the original system entry is empty", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const system = { role: "system", content: "later", timestamp: 2 } as const;
		const reply = fauxAssistantMessage("first");
		const cache = new ContextCache();
		await store.appendEntries(id, [{ kind: SystemEntry.kind }, { kind: "reply", model: [reply] }]);
		await readContext(store, id, { cache });
		await store.appendEntries(id, [{ kind: SystemEntry.kind, model: [system] }]);
		const appended = await readContext(store, id, { cache });
		expect(appended.messages).toEqual([reply, system]);
		expect((await readContext(store, id)).messages).toEqual(appended.messages);
	} finally {
		await store.close();
	}
});
