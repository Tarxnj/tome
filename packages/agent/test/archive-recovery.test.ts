import { expectPresent } from "../../../test/expect-present.ts";
import { it, expect, vi } from "vitest";
import { entryId, conversationId } from "../src/conversations/record-ids.ts";
import {
	exportConversationStore,
	importConversationStore,
	MemoryConversationStore,
	parseStoreArchive,
	serializeStoreArchive,
} from "../src/store/index.ts";

async function withFork() {
	const source = new MemoryConversationStore();
	try {
		const root = await source.createConversation();
		const [a, b] = await source.appendEntries(root.id, [{ kind: "public" }, { kind: "later" }]);
		const boundary = expectPresent(a);
		const fork = await source.forkConversation(root.id, boundary.id);
		await source.appendEntries(fork.id, [{ kind: "edit", edits: [{ target: boundary.id, action: "omit" }] }]);
		const archive = await exportConversationStore(source);
		const parent = expectPresent(archive.conversations[0]),
			child = expectPresent(archive.conversations[1]);
		return { archive, parent, child, boundary, later: expectPresent(b), edit: expectPresent(child.entries[0]) };
	} finally {
		await source.close();
	}
}

it("refuses to export an unavailable head or edit even after a newer reset", async () => {
	const source = new MemoryConversationStore();
	try {
		const target = entryId(999_999);
		for (const entry of [
			{ kind: "forward", head: target },
			{ kind: "edit", edits: [{ target, action: "omit" as const }] },
		]) {
			const { id } = await source.createConversation();
			await source.appendEntries(id, [entry, { kind: "reset", head: "self" }]);
			await expect(exportConversationStore(source, { conversationIds: [id] })).rejects.toThrow(
				`Archive conversation ${id} references unavailable entry ${target}`,
			);
		}
	} finally {
		await source.close();
	}
});

it("rejects malformed raw messages before producing an archive", async () => {
	const source = new MemoryConversationStore();
	try {
		const { id } = await source.createConversation();
		await Reflect.apply(source.appendEntries, source, [
			id,
			[{ kind: "broken", model: [{ role: "user", content: 123, timestamp: 1 }] }],
		]);
		await expect(exportConversationStore(source)).rejects.toThrow(/archive/i);
	} finally {
		await source.close();
	}
});

it("validates archive headers and record shapes even when a caller bypasses text parsing", async () => {
	const { archive, parent } = await withFork();
	expect(() => parseStoreArchive(JSON.stringify({ ...archive, exportedAt: "now" }))).toThrow(/header/);
	const dest = new MemoryConversationStore();
	try {
		for (const changes of [
			{ format: "next" },
			{ conversations: [{ ...parent, conversation: { ...parent.conversation, forkAtEntryId: 1 } }] },
		]) {
			await expect(
				Reflect.apply(importConversationStore, undefined, [
					dest,
					{ ...archive, ...changes },
					{ verifyChecksum: false },
				]),
			).rejects.toThrow(/archive/i);
		}
		expect((await dest.listConversations()).items).toHaveLength(0);
	} finally {
		await dest.close();
	}
});

it("rejects a fork cycle without creating either conversation", async () => {
	const { archive, parent, child, edit } = await withFork();
	const cycle = {
		...parent,
		conversation: { ...parent.conversation, parentId: child.conversation.id, forkAtEntryId: edit.id },
	};
	const dest = new MemoryConversationStore();
	try {
		await expect(
			importConversationStore(dest, { ...archive, conversations: [cycle, child] }, { verifyChecksum: false }),
		).rejects.toThrow(/Cyclic conversation fork/);
		expect((await dest.listConversations()).items).toHaveLength(0);
	} finally {
		await dest.close();
	}
});

it("rejects dangling forks, future entries, unrelated heads and edits outside the inherited prefix before writing", async () => {
	const { archive, parent, child, later, edit, boundary } = await withFork();
	const outsider = {
		...child,
		conversation: { id: child.conversation.id, createdAt: 123 },
		entries: [{ ...edit, edits: [], head: boundary.id }],
	};
	const invalid = [
		[child],
		[{ ...parent, entries: [later, boundary] }],
		[parent, { ...child, entries: [{ ...edit, id: entryId(0) }] }],
		[parent, { ...child, entries: [{ ...edit, id: boundary.id }] }],
		[parent, { ...child, conversation: { ...child.conversation, forkAtEntryId: edit.id } }],
		[{ ...parent, entries: [{ ...boundary, head: later.id }, later] }],
		[parent, outsider],
		[parent, { ...child, entries: [{ ...edit, head: later.id }] }],
		[parent, { ...child, entries: [{ ...edit, edits: [{ target: later.id, action: "omit" as const }] }] }],
	];
	for (const conversations of invalid) {
		const dest = new MemoryConversationStore();
		try {
			await expect(
				importConversationStore(dest, { ...archive, conversations }, { verifyChecksum: false }),
			).rejects.toThrow(/archive/i);
			expect((await dest.listConversations()).items).toHaveLength(0);
		} finally {
			await dest.close();
		}
	}
});

it("checks entry kinds, state and usage before creating a parent for an invalid branch", async () => {
	const { archive, parent, child, edit } = await withFork();
	const usage = {
		input: -1,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 1,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	for (const changes of [
		{ entries: [{ ...edit, kind: "note\0suffix" }] },
		{ state: [{ namespace: "", value: 1 }] },
		{
			state: [
				{ namespace: "sample", value: 1 },
				{ namespace: "sample", value: 2 },
			],
		},
		{ usage: { models: { test: usage }, tools: {} } },
		{ usage: { models: {}, tools: { "": { ...usage, input: 1 } } } },
	]) {
		const dest = new MemoryConversationStore();
		try {
			const data = { ...archive, conversations: [parent, { ...child, ...changes }] };
			await expect(importConversationStore(dest, data, { verifyChecksum: false })).rejects.toThrow();
			expect((await dest.listConversations()).items).toHaveLength(0);
		} finally {
			await dest.close();
		}
	}
});

it("pins the input and import options before asynchronous archive validation", async () => {
	const { archive, parent } = await withFork();
	const dest = new MemoryConversationStore();
	try {
		const options = { idempotencyPrefix: "first" };
		const load = importConversationStore(dest, archive, options);
		Reflect.set(parent.conversation, "metadata", { injected: true });
		options.idempotencyPrefix = "second";
		const restored = await load;
		const id = expectPresent(restored.idMap[String(parent.conversation.id)]);
		expect((await dest.getConversation(id))?.metadata).toBeUndefined();
		expect(await dest.getMemo(`first:created:${parent.conversation.id}`)).toEqual({ conversationId: id });
	} finally {
		await dest.close();
	}
});

it("follows opaque empty cursors for both conversations and entries", async () => {
	const store = new MemoryConversationStore();
	try {
		const first = await store.createConversation();
		const second = await store.createConversation();
		const entries = await store.appendEntries(first.id, [{ kind: "start" }, { kind: "end" }]);
		vi.spyOn(store, "listConversations").mockImplementation(async (_, cursor) =>
			cursor === undefined ? { items: [first], next: "" } : { items: [second] },
		);
		vi.spyOn(store, "scanEntries").mockImplementation(async ({ conversationId }, _, cursor) => {
			if (conversationId !== first.id) return { items: [] };
			return cursor === undefined ? { items: entries.slice(0, 1), next: "" } : { items: entries.slice(1) };
		});
		const archive = await exportConversationStore(store);
		expect(archive.conversations).toMatchObject([
			{ conversation: first, entries },
			{ conversation: second, entries: [] },
		]);
	} finally {
		await store.close();
	}
});

it("resumes after a partial write across export pages without double counting tool usage", async () => {
	const source = new MemoryConversationStore(),
		dest = new MemoryConversationStore();
	try {
		const root = await source.createConversation();
		for (let i = 0; i < 250; i++) await source.createConversation();
		const drafts = Array.from({ length: 501 }, (_, i) => ({ kind: "sample", data: i }));
		await source.appendEntries(root.id, drafts);
		await source.recordUsage(root.id, "tools", "read", {
			input: 1,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 1,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		});
		const archive = await exportConversationStore(source);
		expect(archive.conversations).toHaveLength(251);
		const append = dest.appendEntries.bind(dest);
		vi.spyOn(dest, "appendEntries").mockImplementationOnce(async (...args) => {
			await append(...args);
			throw new Error("network failure");
		});
		await expect(importConversationStore(dest, archive)).rejects.toThrow(/network/);
		const result = await importConversationStore(dest, archive);
		const id = expectPresent(result.idMap[String(root.id)]);
		expect((await dest.listConversations(300)).items).toHaveLength(251);
		expect((await dest.scanEntries({ conversationId: id, order: "ascending" }, 550)).items).toHaveLength(501);
		await importConversationStore(dest, archive);
		expect((await dest.getUsage(id)).tools.read?.totalTokens).toBe(1);
	} finally {
		await dest.close();
		await source.close();
	}
});

it("preserves references across multiple forks, including a fork at an inherited entry", async () => {
	const source = new MemoryConversationStore(),
		dest = new MemoryConversationStore();
	try {
		const start = await source.createConversation();
		const root = expectPresent((await source.appendEntries(start.id, [{ kind: "start", head: "self" }]))[0]);
		const branch = await source.forkConversation(start.id, root.id);
		const own = expectPresent((await source.appendEntries(branch.id, [{ kind: "next", head: root.id }]))[0]);
		const nested = await source.forkConversation(branch.id, own.id);
		await source.appendEntries(nested.id, [{ kind: "nested", head: root.id }]);
		const last = await source.forkConversation(nested.id, root.id);
		await source.appendEntries(last.id, [{ kind: "end", edits: [{ target: root.id, action: "omit" }] }]);
		const archive = await exportConversationStore(source, { conversationIds: [last.id] });
		const restored = await importConversationStore(
			dest,
			{ ...archive, conversations: archive.conversations.toReversed() },
			{ verifyChecksum: false },
		);
		const rows = await dest.scanEntries(
			{ conversationId: expectPresent(restored.idMap[last.id]), order: "ascending" },
			20,
		);
		expect(rows.items.map((row) => row.kind)).toEqual(["start", "end"]);
		expect(rows.items[1]?.edits?.[0]?.target).toBe(rows.items[0]?.id);
	} finally {
		await source.close();
		await dest.close();
	}
});

it("fails explicitly if an adapter drops an entry or a retry loses the fork mapping", async () => {
	const { archive, parent, boundary } = await withFork();
	const dest = new MemoryConversationStore();
	try {
		vi.spyOn(dest, "appendEntries").mockResolvedValueOnce([]);
		await expect(importConversationStore(dest, archive)).rejects.toThrow(/No result for archive entry/);
		await dest.putMemo(`archive:${archive.checksum}:conv:${parent.conversation.id}`, {
			conversationId: 1,
			entryIds: [],
		});
		await expect(importConversationStore(dest, archive)).rejects.toThrow(
			`Missing restored archive entry ${boundary.id}`,
		);
		expect((await dest.listConversations()).items).toHaveLength(1);
	} finally {
		await dest.close();
	}
});

it("exports no conversations for an empty selection and all conversations for an omitted selection", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		await store.appendEntries(id, [{ kind: "note", data: "kept locally" }]);
		const empty = await exportConversationStore(store, { conversationIds: [] });
		expect(empty.conversations).toEqual([]);
		expect((await exportConversationStore(store)).conversations).toMatchObject([{ conversation: { id } }]);
	} finally {
		await store.close();
	}
});

it("exports selected conversations once on adapters without namespace enumeration", async () => {
	const store = new MemoryConversationStore();
	Object.defineProperty(store, "listStateNamespaces", { value: undefined });
	try {
		const { id } = await store.createConversation();
		await store.putState(id, "note", "kept");
		await store.putState(id, "local", "unlisted");
		const stateNamespaces = ["note"];
		const pending = exportConversationStore(store, {
			conversationIds: [id, id, conversationId(300)],
			stateNamespaces,
		});
		stateNamespaces.push("local");
		const archive = await pending;
		expect(archive.conversations).toMatchObject([
			{ conversation: { id }, state: [{ namespace: "note", value: "kept" }] },
		]);
		expect(serializeStoreArchive(archive)).toBe(JSON.stringify(archive));
		const text = serializeStoreArchive(archive, { pretty: true });
		expect(text).toContain('\n  "format"');
		expect(parseStoreArchive(text)).toEqual(archive);
	} finally {
		await store.close();
	}
});
