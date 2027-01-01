import { Type } from "typebox";
import { openNodeSqliteDatabase } from "../../src/sqlite/node.ts";
import { openJobs } from "../../src/jobs/index.ts";
const db = await openNodeSqliteDatabase(process.argv[2]);
const queue = await openJobs(
	db,
	{
		name: "render",
		version: 1,
		request: Type.String(),
		progress: Type.Integer({ minimum: 0, maximum: 100 }),
		input: Type.String(),
		result: Type.String({ minLength: 1 }),
	},
	{ scope: "a", now: () => 100 },
);
await queue.runNext(async (ctx) => {
	await ctx.report(50);
	process.send(await ctx.operationKey("save"));
	return ctx.receive();
});
