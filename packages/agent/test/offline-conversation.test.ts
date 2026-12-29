import { expect, it, onTestFinished } from "vitest";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import {
	exportConversationStore,
	serializeStoreArchive,
	openConversationHistory,
	MemoryConversationStore,
	SqliteConversationStore,
} from "@tome/agent/store";
async function copy(replica: string) {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	const history = await openConversationHistory(db, {
		replica,
		session: "owner/only-this-chat",
		authorize: async () => true,
	});
	onTestFinished(async () => {
		await store.close();
		await db.close();
	});
	return { store, history };
}
it("moves an idle chat between offline stores, retains two diverging transcripts, and restores an explicit winner once", async () => {
	const pc = await copy("desktop");
	const phone = await copy("mobile");
	const target = await pc.store.createConversation();
	const privateChat = await pc.store.createConversation({ metadata: { title: "secret" } });
	await pc.store.appendEntries(privateChat.id, [{ kind: "private-note", data: { text: "sensitive" } }]);
	await pc.store.appendEntries(target.id, [{ kind: "message", data: { text: "start" } }]);
	await pc.store.putState(target.id, "ui.settings", { size: 6 });
	const first = await pc.history.save(pc.store, target.id, { expected: null, id: "root" });
	expect(await pc.history.save(pc.store, target.id, { expected: null, id: "root" })).toEqual(first);
	expect(JSON.stringify(await pc.history.bundle())).not.toContain("sensitive");
	await phone.history.synchronize(pc.history.exchange);
	const local = await phone.history.restore(phone.store, first.id);
	expect(await phone.store.getState(local, "ui.settings")).toEqual({ size: 6 });
	await phone.store.appendEntries(local, [{ kind: "message", data: { text: "phone edit" } }]);
	await pc.store.appendEntries(target.id, [{ kind: "message", data: { text: "computer edit" } }]);
	const phoneHead = await phone.history.save(phone.store, local, { expected: first.id });
	const pcHead = await pc.history.save(pc.store, target.id, { expected: first.id });
	const conflict = await pc.history.synchronize(phone.history.exchange);
	expect(conflict.kind).toBe("conflict");
	const chosen = await pc.history.resolve({ expected: [pcHead.id, phoneHead.id], keep: phoneHead.id });
	await phone.history.synchronize(pc.history.exchange);
	const other = new MemoryConversationStore();
	onTestFinished(() => other.close());
	const selected = await phone.history.restore(other, chosen.id);
	expect(await phone.history.restore(other, chosen.id)).toBe(selected);
	expect((await other.listConversations(10)).items.length).toBe(1);
	const entries = await other.scanEntries({ conversationId: selected, order: "ascending" }, 10);
	expect(entries.items.map((row) => row.data)).toEqual([{ text: "start" }, { text: "phone edit" }]);
	expect(await other.getActiveRun(selected)).toBeUndefined();
	const alt = await phone.history.restore(other, pcHead.id);
	expect(alt).not.toEqual(selected);
	expect((await other.scanEntries({ conversationId: alt, order: "ascending" }, 10)).items.at(-1)?.data).toEqual({
		text: "computer edit",
	});
});

it("rejects unknown, tampered and unrelated archives before importing a history", async () => {
	const pc = await copy("desktop");
	const phone = await copy("phone");
	const target = await pc.store.createConversation();
	await pc.store.appendEntries(target.id, [{ kind: "note", data: { text: "before" } }]);
	const first = await pc.history.save(pc.store, target.id, { expected: null });
	const bundle = await pc.history.bundle();
	await pc.store.createConversation();
	const extra = serializeStoreArchive(await exportConversationStore(pc.store));
	for (const value of [
		{ ...first.value, archive: extra },
		{ ...first.value, archive: first.value.archive.replace("before", "forged") },
		{ ...first.value, conversationId: 999 },
		{ ...first.value, archive: "not an archive" },
	]) {
		await expect(phone.history.exchange({ ...bundle, commits: [{ ...first, value }] })).rejects.toThrow();
		expect(await phone.history.read()).toEqual({ kind: "empty" });
	}
	await expect(phone.history.restore(phone.store, first.id)).rejects.toThrow();
});

it("does not archive work in progress or proceed without a transaction", async () => {
	const { store, history } = await copy("desktop");
	const { id } = await store.createConversation();
	const other = new MemoryConversationStore();
	onTestFinished(() => other.close());
	await expect(history.save(other, id, { expected: null })).rejects.toThrow(/Missing conversation/);
	await store.admitSubmission(id, { type: "input", content: "in progress" }, { now: 1, runIdFactory: () => "live" });
	await expect(history.save(store, id, { expected: null })).rejects.toThrow(/idle/);
	expect(await history.read()).toEqual({ kind: "empty" });
	await store.clearActiveRun(id, "live");
	const saved = await history.save(store, id, { expected: null });
	Object.defineProperty(other, "transaction", { value: undefined });
	await expect(history.restore(other, saved.id)).rejects.toThrow(/transactional/);
	await expect(history.save(other, id, { expected: null })).rejects.toThrow(/transactional/);
	expect((await other.listConversations(5)).items).toEqual([]);
});

it.each(["created", "conv"])("rejects a %s restore record pointing to a missing conversation", async (stage) => {
	const { store, history } = await copy("source");
	const chat = await store.createConversation();
	const saved = await history.save(store, chat.id, { expected: null });
	const archive = await exportConversationStore(store);
	const other = new MemoryConversationStore();
	onTestFinished(() => other.close());
	await other.putMemo(`archive:${archive.checksum}:${stage}:${chat.id}`, { conversationId: 100, entryIds: [] });
	await expect(history.restore(other, saved.id)).rejects.toThrow("Missing restored conversation");
	expect((await other.listConversations()).items).toHaveLength(0);
});
