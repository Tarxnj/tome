import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createRuntime, defineExtension, defineTool, SqliteConversationStore } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const dir = await mkdtemp(join(tmpdir(), "tome-durable-example-"));
const dbPath = join(dir, "tome.sqlite");
let chargeCount = 0;

const chargeCard = defineTool({
	name: "charge_card",
	description: "Record a completed local charge before waiting for approval.",
	parameters: Type.Object({ amount: Type.Number() }),
	replay: "unsafe",
	async execute({ amount }) {
		chargeCount++;
		return { output: [{ type: "text", text: `Charged $${amount}` }] };
	},
});

const waitApproval = defineTool({
	name: "wait_approval",
	description: "Park until an operator approves the release.",
	parameters: Type.Object({ orderId: Type.String() }),
	replay: "safe",
	async execute({ orderId }, api) {
		if (!api.wake) {
			return {
				kind: "sleep",
				signals: [{ signal: "order.approve", key: orderId }],
				checkpoint: { orderId },
			};
		}
		return { output: [{ type: "text", text: `Approved ${orderId}` }] };
	},
});

const billingExtension = defineExtension({
	name: "billing",
	tools: [chargeCard, waitApproval],
});

async function openStack(responses: ReturnType<typeof fauxAssistantMessage>[]) {
	const scripted = fauxProvider();
	scripted.setResponses(responses);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();

	const db = await openNodeSqliteDatabase(dbPath);
	const store = await SqliteConversationStore.open(db);
	const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 15, ownsDb: false });
	const runtime = createRuntime({
		models,
		store,
		engine,
		extensions: [billingExtension],
		ownsStore: false,
		ownsEngine: true,
	});
	return { db, engine, runtime, model };
}

try {
	const first = await openStack([
		fauxAssistantMessage([fauxToolCall("charge_card", { amount: 49 }, { id: "c1" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("wait_approval", { orderId: "ord-42" }, { id: "c2" })], {
			stopReason: "toolUse",
		}),
	]);
	const parked = Promise.withResolvers<string>();
	first.runtime.subscribe((event) => {
		if (event.type === "tool_parked") parked.resolve(event.runId);
	});
	const conv1 = await first.runtime.createConversation({
		agent: { model: { provider: first.model.provider, modelId: first.model.id } },
	});
	await conv1.submit({ type: "input", content: "Charge $49 and wait for approval on ord-42." });
	const runId = await parked.promise;
	const deadline = AbortSignal.timeout(10000);
	while ((await first.engine.getRunRecord(runId))?.status !== "suspended")
		await delay(10, undefined, { signal: deadline });
	console.log("Saved the wait for order.approve. Closing SQLite.");
	await first.runtime.close();
	await first.db.close();

	const second = await openStack([fauxAssistantMessage("Order ord-42 is approved and complete.")]);
	try {
		const conv2 = await second.runtime.openConversation(conv1.id);
		if (!conv2) throw new Error("Conversation missing after restart");
		await second.runtime.sendSignal(runId, "order.approve", "ord-42", { approver: "ops" });
		await conv2.waitForIdle();
		const result = await second.engine.waitForRun(runId, AbortSignal.timeout(10000));
		if (result.status !== "completed" || chargeCount !== 1)
			throw new Error("Expected a completed run and one charge.");
		const history = await second.engine.getRunHistory(runId);
		console.log("Run status:", result.status);
		console.log("Already committed charge executions across parked reopen:", chargeCount);
		console.log("Durable journal entries:", history.length);
	} finally {
		await second.runtime.close();
		await second.db.close();
	}
} finally {
	await rm(dir, { recursive: true, force: true });
}
