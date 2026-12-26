import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { openNodeJsonlDatabase } from "@tome/spine/sqlite/jsonl/node";
const path = process.argv[2];
let db = await openNodeJsonlDatabase(path);
await db.exec("CREATE TABLE data(id INTEGER PRIMARY KEY) STRICT");
const write = fs.writeSync;
const sync = fs.fsyncSync;
const events = [];
fs.writeSync = (...args) => {
	events.push("write");
	return write(...args);
};
fs.fsyncSync = (...args) => {
	events.push("sync");
	return sync(...args);
};
syncBuiltinESMExports();
await db.run("INSERT INTO data VALUES(1)");
events.push("accepted");
assert.deepEqual(events, ["write", "sync", "accepted"]);
fs.writeSync = (fd, buffer, offset) => {
	write(fd, buffer, offset, Math.floor((buffer.length - offset) / 2));
	throw new Error("injected partial journal write");
};
syncBuiltinESMExports();
await assert.rejects(db.run("INSERT INTO data VALUES(2)"), /injected partial/);
await assert.rejects(db.get("SELECT * FROM data"), /close and reopen/);
await db.close();
fs.writeSync = write;
fs.fsyncSync = sync;
syncBuiltinESMExports();
db = await openNodeJsonlDatabase(path);
assert.deepEqual(
	(await db.all("SELECT id FROM data")).map((row) => row.id),
	[1],
);
let stalled = 0;
fs.writeSync = () => {
	if (++stalled > 1) throw new Error("repeated an empty write");
	return 0;
};
syncBuiltinESMExports();
await assert.rejects(db.run("INSERT INTO data VALUES(3)"), /no progress/);
assert.equal(stalled, 1);
await assert.rejects(db.get("SELECT * FROM data"), /close and reopen/);
await db.close();
fs.writeSync = write;
syncBuiltinESMExports();
db = await openNodeJsonlDatabase(path);
await db.run("INSERT INTO data VALUES(4)");
assert.deepEqual(
	(await db.all("SELECT id FROM data ORDER BY id")).map((r) => r.id),
	[1, 4],
);
await db.close();
process.stdout.write(
	`${JSON.stringify({
		fsyncBeforeAccepted: true,
		partialWriteRejected: true,
		poisonedConnection: true,
		recoveredAcceptedOnly: true,
	})}\n`,
);
