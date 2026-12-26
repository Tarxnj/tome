import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
	defineEngineFactory,
	type ActivityContext,
	type DurableEngine,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { sqliteEngineFactory } from "@tome/engine-sqlite/node";

for (const name of ["@tome/agent", "@tome/ai"]) {
	assert.equal(existsSync(`node_modules/${name}`), false);
	assert.throws(() => import.meta.resolve(name), { code: "ERR_MODULE_NOT_FOUND" });
}
const installed = JSON.parse(readFileSync("node_modules/@tome/engine-sqlite/package.json", "utf8"));
assert.deepEqual(Object.keys(installed.dependencies).sort(), ["@tome/core", "@tome/spine"]);

let calls = 0;
const activities = {
	async double(input: number, context: ActivityContext): Promise<number> {
		assert.equal(context.runId, "engine-only");
		calls++;
		return input * 2;
	},
};
const workflow: WorkflowDefinition<number, number, typeof activities> = {
	name: "standalone.double",
	async run(context, input) {
		return context.step("double", "double", input);
	},
};
const factory = defineEngineFactory({
	name: "standalone-sqlite",
	create: () => sqliteEngineFactory.create({ path: "engine.sqlite", pollIntervalMs: 10 }),
});
const engine = await factory.create();
assert(engine instanceof SqliteDurableEngine);
const contract: DurableEngine = engine;
contract.register({ workflows: [workflow], activities });
try {
	assert.equal((await contract.startRun({ runId: "engine-only", workflow: workflow.name, input: 21 })).created, true);
	assert.deepEqual(await contract.waitForRun("engine-only"), { status: "completed", value: 42 });
} finally {
	await contract.close();
}

const reopened = await factory.create();
reopened.register({ workflows: [workflow], activities });
try {
	assert.equal((await reopened.startRun({ runId: "engine-only", workflow: workflow.name, input: 21 })).created, false);
	assert.deepEqual(await reopened.waitForRun("engine-only"), { status: "completed", value: 42 });
	assert.equal(calls, 1);
} finally {
	await reopened.close();
}
console.log(
	"Standalone SQLite workflow completed with 42; reopened without repeating its activity; no agent or AI installed.",
);
