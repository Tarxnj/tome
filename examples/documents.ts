import assert from "node:assert/strict";
import { createResourceView } from "@tome/spine/client";
import { DocumentConflict, type DocumentEdit, openDocuments, openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { Type } from "typebox";

const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
try {
	const task = Type.Object({ title: Type.String(), done: Type.Boolean() }, { additionalProperties: false });
	const tasks = await openDocuments(db, "editor", task);
	const view = createResourceView(() => tasks.read("draft"));
	const ready = Promise.withResolvers<void>();
	const unsubscribe = view.subscribe(ready.resolve);
	try {
		await ready.promise;
		const draft = { title: "Write introduction", done: false };
		const edit: DocumentEdit<typeof draft> = { kind: "set", key: "draft", expected: 0, value: draft };
		await tasks.commit([edit]);
		await assert.rejects(tasks.commit([edit]), DocumentConflict);
		await view.refresh();
		assert.deepEqual(view.getSnapshot(), { status: "ready", value: { present: true, revision: 1, value: draft } });
		console.log("Saved revision 1 and rejected a stale edit.");
	} finally {
		unsubscribe();
	}
} finally {
	await db.close();
}
