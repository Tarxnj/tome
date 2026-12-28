import assert from "node:assert/strict";
import { Type } from "typebox";
import { definePlugin, PluginHost } from "@tome/spine";
import { openJobs } from "@tome/spine/jobs";
import { defineObject, openObject, sqliteObject } from "@tome/spine/objects";
import { openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";

// A reading group submits a chapter for a word count. The reader sees only the result.
const chapter = defineObject({
	name: "chapter",
	version: 1,
	key: Type.String(),
	view: Type.Union([Type.Literal("new"), Type.Literal("queued"), Type.Integer()]),
	methods: { submit: { input: Type.String({ minLength: 1 }), result: Type.Boolean() } },
});

const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
await db.exec("CREATE TABLE chapters (id TEXT PRIMARY KEY, words INTEGER) STRICT");
const jobs = await openJobs(
	db,
	{
		name: "words",
		version: 1,
		request: Type.String(),
		result: Type.Integer(),
		progress: Type.Null(),
		input: Type.Null(),
	},
	{ scope: "reading-group" },
);

type Member = "editor" | "reader";
const chapters = sqliteObject<typeof chapter, Member, string>(chapter, db, {
	async authorize(_tx, { principal, action, key }) {
		if (key !== "intro" || (action === "submit" && principal !== "editor")) throw new Error("Access denied");
		return key;
	},
	async read(tx, id) {
		const row = await tx.get<{ words: number | null }>("SELECT words FROM chapters WHERE id=?", id);
		if (!row) return "new";
		return row.words ?? "queued";
	},
	methods: {
		async submit(tx, id, text) {
			const created = await jobs.submitIn(tx, id, text);
			if (created) await tx.run("INSERT INTO chapters(id) VALUES (?)", id);
			return created;
		},
	},
});

const library = definePlugin<void, Member>({
	name: "library",
	version: "1",
	start: () => ({ objects: [chapters] }),
});
const host = new PluginHost([library]);
try {
	await host.start();
	// An app derives each identity from an authenticated connection.
	const editor = await openObject(host.connectObjects("editor"), chapter, "intro");
	const reader = await openObject(host.connectObjects("reader"), chapter, "intro");
	await assert.rejects(reader.call("submit", "forbidden"));
	const counted = Promise.withResolvers<number>();
	const unsubscribe = reader.subscribe(() => {
		const snapshot = reader.getSnapshot();
		if (snapshot.status === "ready" && typeof snapshot.value === "number") counted.resolve(snapshot.value);
	});
	try {
		assert.equal(await editor.call("submit", "A chapter begins."), true);
		assert.equal(await editor.call("submit", "A chapter begins."), false);
		await jobs.runNext(
			({ request }) => Promise.resolve(request.match(/\S+/g)?.length ?? 0),
			async (tx, job) => {
				await tx.run("UPDATE chapters SET words=? WHERE id=?", job.result, job.id);
			},
		);
		assert.equal(await counted.promise, 3);
		console.log("The reader received a live word count of 3.");
	} finally {
		unsubscribe();
	}
	host.revokeObjects((member) => member === "reader");
	assert.equal(reader.getSnapshot().status, "unavailable");
} finally {
	await host.close();
	await db.close();
}
