import { expectPresent } from "../../../../test/expect-present.ts";
import { appendFileSync, writeFileSync } from "node:fs";
import { createRuntime, defineExtension, defineTool } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteEngine } from "../../src/node.ts";
import { crashWorker } from "../../../../test/fixtures/worker-crash.ts";

const mode = process.argv[2];
const dbPath = expectPresent(process.argv[3]);
const sideEffectLog = expectPresent(process.argv[4]);
const convIdArg = process.argv[5];
const runIdArg = process.argv[6];

const scripted = fauxProvider();
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const chargeTool = defineTool({
	name: "charge_card",
	description: "Side-effecting unsafe tool",
	parameters: Type.Object({ amount: Type.Number() }),
	replay: "unsafe",
	async execute({ amount }) {
		appendFileSync(sideEffectLog, `charge:${amount}\n`);
		return { output: [{ type: "text", text: `charged:${amount}` }] };
	},
});

const waitApprovalTool = defineTool({
	name: "wait_approval",
	description: "Parks on approval signal",
	parameters: Type.Object({ id: Type.String() }),
	replay: "safe",
	async execute({ id }, api) {
		if (!api.wake) {
			return { kind: "sleep", signals: [{ signal: "approve", key: id }], checkpoint: { id } };
		}
		return { output: [{ type: "text", text: `approved:${id}` }] };
	},
});

const slowSafeTool = defineTool({
	name: "fetch_report",
	description: "Safe idempotent tool interrupted mid-flight on worker 1",
	parameters: Type.Object({ name: Type.String() }),
	replay: "safe",
	async execute({ name }) {
		appendFileSync(sideEffectLog, `fetch:${name}\n`);
		if (mode === "start-inflight") {
			process.stdout.write(`IN_TOOL\n`);
			await new Promise((r) => setTimeout(r, 60_000));
		}
		return { output: [{ type: "text", text: `report:${name}` }] };
	},
});

if (mode === "session-queue") {
	const queue = await openNodeSqliteEngine(dbPath, { worker: false });
	queue.register({
		workflows: [
			{
				name: "work",
				async run(_ctx, input) {
					return input;
				},
			},
		],
		activities: {},
	});
	const session = await queue.openRunSession("screen");
	await session.startRun({ runId: "preview", workflow: "work", input: "preview" });
	await queue.startRun({ runId: "publish", workflow: "work", input: "publish" });
	crashWorker();
}

const store = await openNodeSqliteStore(dbPath);
const engine = await openNodeSqliteEngine(dbPath, {
	leaseMs: mode === "start-handoff" ? 60_000 : 500,
	pollIntervalMs: 15,
});
const atYield = Promise.withResolvers<void>();
const finishYield = Promise.withResolvers<void>();

const runtime = createRuntime({
	models,
	store,
	engine,
	extensions: [
		defineExtension({
			name: "billing",
			tools: [chargeTool, waitApprovalTool, slowSafeTool],
			...(mode === "start-handoff"
				? {
						hooks: {
							async onYield() {
								atYield.resolve();
								await finishYield.promise;
							},
						},
					}
				: {}),
		}),
	],
	ownsStore: true,
	ownsEngine: true,
	pollIntervalMs: 15,
});

if (mode === "start-admitted") {
	const conv = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	conv.subscribe((event) => {
		if (event.type === "entry_appended" && event.entries.some((entry) => entry.kind === "tome.user")) {
			writeFileSync(sideEffectLog, String(conv.id));
			crashWorker();
		}
	});
	await conv.prompt("Accepted input", { requestId: "delivery-42" });
	throw new Error("The admission fixture did not reach the expected process boundary");
} else if (mode === "start-handoff") {
	scripted.setResponses([fauxAssistantMessage("First answer")]);
	const conv = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	const first = await conv.submit({ type: "input", content: "First question" });
	await atYield.promise;
	const queued = await conv.followUp("Second question");
	conv.subscribe((event) => {
		if (event.type === "run_end" && event.runId === first.runId) {
			writeFileSync(sideEffectLog, String(queued.id));
			crashWorker();
		}
	});
	finishYield.resolve();
	await conv.waitForIdle();
	throw new Error("The handoff fixture did not reach the expected process boundary");
} else if (mode === "start-parked") {
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("charge_card", { amount: 99 }, { id: "c-charge" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage([fauxToolCall("wait_approval", { id: "ord-1" }, { id: "c-wait" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Should not run in worker 1"),
	]);
	const conv = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	runtime.subscribe((event) => {
		if (event.type === "tool_parked") {
			setTimeout(() => {
				process.stdout.write(`PARKED:${conv.id}:${event.runId}\n`);
			}, 40);
		}
	});
	await conv.submit({ type: "input", content: "Charge and wait for approval" });
	await new Promise((r) => setTimeout(r, 60_000));
} else if (mode === "resume-parked") {
	scripted.setResponses([fauxAssistantMessage("Order ord-1 finalized after restart.")]);
	await engine.recover({ forceReclaimAll: true });
	const conv = await runtime.openConversation(Number(convIdArg) as never);
	if (!conv) throw new Error("Conversation missing after restart");
	const delivery = await runtime.sendSignal(expectPresent(runIdArg), "approve", "ord-1", { ok: true });
	if (delivery !== "delivered") {
		throw new Error(`Expected signal delivery for ${runIdArg}, got ${delivery}`);
	}
	await conv.waitForIdle();
	const entries = (await conv.entries({}, 100)).items;
	process.stdout.write(`RESUMED:${JSON.stringify({ count: entries.length })}\n`);
	await runtime.close();
} else if (mode === "start-inflight") {
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("fetch_report", { name: "q4" }, { id: "c-rep" })], {
			stopReason: "toolUse",
		}),
	]);
	const conv = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	const handle = await conv.submit({ type: "input", content: "Fetch report" });
	process.stdout.write(`STARTED:${conv.id}:${handle.runId}\n`);
	await new Promise((r) => setTimeout(r, 60_000));
} else if (mode === "resume-inflight") {
	scripted.setResponses([fauxAssistantMessage("Report q4 delivered after SIGKILL.")]);
	const conv = await runtime.openConversation(Number(convIdArg) as never);
	if (!conv) throw new Error("Conversation missing after restart");
	await conv.waitForIdle();
	const entries = (await conv.entries({}, 100)).items;
	process.stdout.write(`RESUMED:${JSON.stringify({ count: entries.length, callCount: scripted.state.callCount })}\n`);
	await runtime.close();
}
