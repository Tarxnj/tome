import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRuntime,
	defineAgent,
	defineState,
	defineTool,
	defineWorkflow,
	SqliteConversationStore,
} from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const Todos = defineState<{ readonly items: readonly string[] }>({
	namespace: "app.todos",
	initial: () => ({ items: [] }),
	forkPolicy: "asOf",
});

const orderFulfillment = defineWorkflow<
	{ readonly orderId: string },
	{ readonly orderId: string; readonly approvedBy: string }
>({
	name: "app.order.fulfill",
	version: 1,
	async run(wf, input) {
		await wf.step("reserve", "inventory.reserve", { orderId: input.orderId });
		const wake = await wf.waitForSignal<{ readonly approver: string }>("approval", [
			{ signal: "order.approved", key: input.orderId },
		]);
		if (wake.kind !== "signal") {
			throw new Error("Order approval timed out");
		}
		await wf.step("ship", "inventory.ship", { orderId: input.orderId, approver: wake.value.approver });
		return { orderId: input.orderId, approvedBy: wake.value.approver };
	},
});

const addTodoTool = defineTool({
	name: "add_todo",
	description: "Add an item to the conversation todo list.",
	parameters: Type.Object({ item: Type.String() }),
	replay: "safe",
	async execute({ item }, api) {
		const next = await api.updateState(Todos, (current) =>
			current.items.includes(item) ? current : { items: [...current.items, item] },
		);
		return { output: [{ type: "text", text: `Saved todo (${next.items.length} total)` }] };
	},
});

const dir = await mkdtemp(join(tmpdir(), "tome-bg-wf-"));
const dbPath = join(dir, "state.sqlite");

const scripted = fauxProvider();
scripted.setResponses([
	fauxAssistantMessage([fauxToolCall("add_todo", { item: "Ship order #42" }, { id: "t-1" })], {
		stopReason: "toolUse",
	}),
	fauxAssistantMessage([fauxText("Added the todo item.")]),
]);
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const planner = defineAgent({
	name: "planner",
	model: { provider: model.provider, modelId: model.id },
	tools: [addTodoTool],
});

let reserveCount = 0;
let shipCount = 0;
const reservedDone = Promise.withResolvers<void>();
const activities = {
	"inventory.reserve": async () => {
		reserveCount++;
		reservedDone.resolve();
		return { reserved: true };
	},
	"inventory.ship": async () => {
		shipCount++;
		return { shipped: true };
	},
};

try {
	let todos: { readonly items: readonly string[] };
	let snapCount = 0;
	let workflowRunId = "";

	const db1 = await openNodeSqliteDatabase(dbPath);
	const store1 = await SqliteConversationStore.open(db1);
	const engine1 = await SqliteDurableEngine.open(db1, {
		workerId: "worker-1",
		pollIntervalMs: 15,
		ownsDb: false,
	});
	const runtime1 = createRuntime({
		models,
		agents: [planner],
		workflows: [orderFulfillment],
		activities,
		store: store1,
		engine: engine1,
		ownsStore: false,
		ownsEngine: true,
	});
	try {
		const conv = await runtime1.fromAgent(planner);
		const reply = await conv.prompt("Add 'Ship order #42' to my todos.");
		assert.equal(reply.submission.status, "done");
		todos = await conv.readState(Todos);
		assert.deepEqual(todos.items, ["Ship order #42"]);
		const snap = await conv.snapshot({ limit: 10 });
		snapCount = snap.entries.length;

		const wfHandle = await runtime1.startWorkflow(
			orderFulfillment,
			{ orderId: "order-42" },
			{ runId: "order-42-run", concurrencyKey: "order:order-42" },
		);
		workflowRunId = wfHandle.runId;
		await reservedDone.promise;
		const deadline = Date.now() + 5_000;
		for (;;) {
			const record = await engine1.getRunRecord(wfHandle.runId);
			if (record?.status === "suspended") break;
			if (record && (record.status === "completed" || record.status === "failed" || record.status === "cancelled")) {
				throw new Error(`Workflow reached unexpected terminal status: ${record.status}`);
			}
			if (Date.now() > deadline) {
				throw new Error("Timed out waiting for workflow to suspend on approval signal");
			}
			await new Promise((r) => setTimeout(r, 5));
		}
	} finally {
		await runtime1.close();
		await store1.close();
		await db1.close();
	}

	const db2 = await openNodeSqliteDatabase(dbPath);
	const store2 = await SqliteConversationStore.open(db2);
	const engine2 = await SqliteDurableEngine.open(db2, {
		workerId: "worker-2",
		pollIntervalMs: 15,
		ownsDb: false,
	});
	const runtime2 = createRuntime({
		models,
		agents: [planner],
		workflows: [orderFulfillment],
		activities,
		store: store2,
		engine: engine2,
		ownsStore: false,
		ownsEngine: true,
	});
	try {
		const resumed = runtime2.workflow<{ readonly orderId: string; readonly approvedBy: string }>(workflowRunId);
		assert.equal(await resumed.signal("order.approved", "order-42", { approver: "ops-lead" }), "delivered");
		const outcome = await resumed.result();
		assert.equal(outcome.status, "completed");
		assert.deepEqual(outcome.value, { orderId: "order-42", approvedBy: "ops-lead" });
		assert.equal(reserveCount, 1);
		assert.equal(shipCount, 1);
		console.log("Todos:", todos.items);
		console.log("Snapshot entries:", snapCount);
		console.log("Workflow outcome:", outcome.status, outcome.value);
		console.log("Reserve runs across restart:", reserveCount, "Ship runs:", shipCount);
	} finally {
		await runtime2.close();
		await store2.close();
		await db2.close();
	}
} finally {
	await rm(dir, { recursive: true, force: true });
}
