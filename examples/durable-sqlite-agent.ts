import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createRuntime, defineExtension, defineTool, SqliteConversationStore } from "@tome/agent";
import { contentText, createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/spine/context";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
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
		const key = await api.putMemo("decision", crypto.randomUUID(), { ifAbsent: true });
		if (!api.wake) {
			return {
				kind: "sleep",
				signals: [{ signal: "order.approve", key }],
				checkpoint: { orderId },
			};
		}
		if (api.wake.kind !== "signal" || api.wake.key !== key || api.wake.value !== "approve") {
			return { isError: true, output: [{ type: "text", text: `Declined ${orderId}` }] };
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
		ownsStore: true,
		ownsEngine: true,
	});
	async function close() {
		try {
			await runtime.close();
		} finally {
			await db.close();
		}
	}
	return { engine, runtime, model, close };
}

async function startOrder() {
	const first = await openStack([
		fauxAssistantMessage([fauxToolCall("charge_card", { amount: 49 }, { id: "c1" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("wait_approval", { orderId: "ord-42" }, { id: "c2" })], {
			stopReason: "toolUse",
		}),
	]);
	try {
		const deadline = AbortSignal.timeout(10_000);
		const context = withAbortSignal(deadline, BACKGROUND_CONTEXT);
		const conversation = await first.runtime.createConversation({
			agent: { model: { provider: first.model.provider, modelId: first.model.id } },
		});
		const { runId } = await conversation.submit(
			{ type: "input", content: "Charge $49 and wait for approval on ord-42." },
			context,
		);
		assert.ok(runId);
		for (;;) {
			const run = await first.engine.getRunRecord(runId);
			if (run?.status === "suspended" && run.waitingSignals?.some((item) => item.signal === "order.approve")) {
				console.log("Saved the wait for order.approve. Closing SQLite.");
				return { runId, conversationId: conversation.id };
			}
			if (run?.outcome) throw new Error(`Order ${run.status} before requesting approval`);
			await delay(10, undefined, { signal: deadline });
		}
	} finally {
		await first.close();
	}
}

try {
	const { conversationId, runId } = await startOrder();
	const second = await openStack([fauxAssistantMessage("The release decision for ord-42 is recorded.")]);
	try {
		const conv2 = await second.runtime.openConversation(conversationId);
		if (!conv2) throw new Error("Conversation missing after restart");
		const saved = await second.engine.getRunRecord(runId);
		const request = saved?.waitingSignals?.find((item) => item.signal === "order.approve");
		assert.ok(request);
		assert.equal(await second.runtime.sendSignal(runId, request.signal, request.key, "approve"), "delivered");
		const deadline = AbortSignal.timeout(10_000);
		await conv2.waitForIdle(withAbortSignal(deadline, BACKGROUND_CONTEXT));
		const result = await second.engine.waitForRun(runId, deadline);
		assert.equal(result.status, "completed");
		assert.equal(chargeCount, 1);
		const decision = (await conv2.snapshot()).entries
			.flatMap((entry) => entry.model ?? [])
			.find((message) => message.role === "toolResult" && message.toolName === "wait_approval");
		assert.ok(decision?.role === "toolResult" && !decision.isError);
		assert.equal(contentText(decision.content), "Approved ord-42");
		const history = await second.engine.getRunHistory(runId);
		console.log("Run status:", result.status);
		console.log("Already committed charge executions across parked reopen:", chargeCount);
		console.log("Durable journal entries:", history.length);
	} finally {
		await second.close();
	}
} finally {
	await rm(dir, { recursive: true, force: true });
}
