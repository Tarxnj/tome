import { collect, checkReleased } from "./garbage-collection.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import assert from "node:assert/strict";
import { createDocuments, defineDocument, SqliteConversationStore } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { Type } from "typebox";

const text = defineDocument({
	name: "panel",
	scope: "conversation",
	keyed: true,
	schema: Type.Object({ number: Type.Integer(), text: Type.String() }),
	initial() {
		return { number: -1, text: "" };
	},
});
const dir = await mkdtemp(join(tmpdir(), "documents-"));
const open = async () =>
	SqliteConversationStore.open(await openNodeSqliteDatabase(join(dir, "doc.sqlite")), { ownsDb: true });
const payload = (n) => ({ number: n, text: n + "x".repeat(4000) });
async function writeBatch(store, conversationId, offset) {
	const refs = [];
	await store.transaction(async ({ documents }) => {
		for (let i = offset; i < offset + 100; i++) {
			const handle = await documents.acquire(text, { conversationId, key: `doc-${i}` });
			refs.push(new WeakRef(handle));
			await documents.write(handle, payload(i));
		}
	});
	return refs;
}
async function check(store, id, offset) {
	const docs = createDocuments(store);
	for (let i = offset; i < offset + 100; i++) {
		const next = await docs.open(text, { conversationId: id, key: `doc-${i}` });
		assert.deepEqual(await docs.read(next), payload(i));
	}
}
let store = await open();
try {
	const { id } = await store.createConversation();
	await writeBatch(store, id, 0);
	await check(store, id, 0);
	const base = (await collect()).heapUsed;
	for (let i = 1; i <= 10; i++) {
		const refs = await writeBatch(store, id, i * 100);
		await store.close();
		store = await open();
		await check(store, id, i * 100);
		const end = (await collect()).heapUsed;
		checkReleased(refs);
		console.log(JSON.stringify({ reopen: i, documents: 100, heapDeltaKiB: Math.round((end - base) / 1024) }));
	}
	const docs = createDocuments(store);
	const handle = await docs.open(text, { conversationId: id, key: "doc-0" });
	await assert.rejects(() => docs.write(handle, { text: 23, number: "broken" }));
	assert.deepEqual(await docs.read(handle), payload(0));
	console.log("Rejected wrong types and preserved the earliest committed value.");
} finally {
	await store.close();
	await rm(dir, { recursive: true, force: true });
}
