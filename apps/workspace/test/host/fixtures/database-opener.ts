import { expectCapability, expectPresent } from "../../../../../test/expect-present.ts";
import { once } from "node:events";
import { NodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { TomeDb } from "../../../src/storage/database.js";

const transaction = NodeSqliteDatabase.prototype.transaction;
NodeSqliteDatabase.prototype.transaction = async function (fn) {
	NodeSqliteDatabase.prototype.transaction = transaction;
	const start = once(process, "message");
	expectCapability(process, "send").send("ready");
	await start;
	return this.transaction(fn);
};

try {
	const db = await TomeDb.open(expectPresent(process.argv[2]));
	try {
		expectCapability(process, "send").send({
			agents: (await db.listAgents()).map((agent) => agent.id),
			settings: Boolean((await db.getSettings()).userName),
		});
	} finally {
		await db.close();
	}
} catch (error) {
	expectCapability(process, "send").send({ error: String(error) });
} finally {
	process.disconnect?.();
}
