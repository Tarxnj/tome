import { openNodeJsonlDatabase } from "@tome/spine/sqlite/jsonl/node";
const db = await openNodeJsonlDatabase(process.argv[2]);
await db.exec("CREATE TABLE accepted(id INTEGER PRIMARY KEY, intent TEXT, signal TEXT) STRICT");
await db.run("INSERT INTO accepted VALUES(1, ?, ?)", "accepted-intent", "accepted-signal");
await db.transaction(async (tx) => {
	await tx.run("INSERT INTO accepted VALUES(2, ?, ?)", "uncommitted", "uncommitted");
	process.stdout.write("IN_TRANSACTION\n");
	await new Promise(() => {
		setInterval(() => {}, 1000);
	});
});
