import assert from "node:assert/strict";
import { replicaSource } from "@tome/spine/client";
import { openChangeFeed, openMirror } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { openState } from "@tome/spine/state";
import { Type } from "typebox";

const db = await openNodeSqliteDatabase(":memory:");
const second = await openNodeSqliteDatabase(":memory:");
try {
	await db.exec("CREATE TABLE notes (title TEXT NOT NULL)");
	const notes = await openChangeFeed<string[], string>(db, {
		name: "shared-notes",
		async snapshot(sql) {
			const rows = await sql.all<{ title: string }>("SELECT title FROM notes ORDER BY rowid");
			return rows.map((row) => row.title);
		},
	});

	// A remote app can use an authenticated GET for read and socket notifications for subscribe.
	const updates = new EventTarget();
	const projection = {
		value: Type.Array(Type.String()),
		change: Type.String(),
		apply: (titles: string[], title: string) => [...titles, title],
	};
	const mirror = await openMirror(second, { name: "member-notes", ...projection });
	await mirror.pull(notes.read);
	const source = replicaSource({
		...projection,
		read: notes.read,
		subscribe(invalidate) {
			updates.addEventListener("changed", invalidate);
			return () => updates.removeEventListener("changed", invalidate);
		},
	});
	const state = await openState(source);
	try {
		const rendered = Promise.withResolvers<void>();
		const unsubscribe = state.subscribe(() => {
			console.log(state.getSnapshot().value.join(", "));
			rendered.resolve();
		});
		const cursor = await notes.write(async (sql) => {
			const title = "Draft";
			await sql.run("INSERT INTO notes VALUES (?)", title);
			return title;
		});
		updates.dispatchEvent(new Event("changed"));
		await rendered.promise;
		unsubscribe();
		assert.deepEqual(state.getSnapshot().cursor, cursor);
		assert.deepEqual(state.getSnapshot().value, ["Draft"]);
		const synced = await mirror.pull(notes.read);
		assert.deepEqual(synced.cursor, cursor);
		assert.deepEqual((await mirror.read())?.value, ["Draft"]);
	} finally {
		await state.close();
	}
} finally {
	await second.close();
	await db.close();
}
