import assert from "node:assert/strict";
import { createRuntime, defineAgent, defineState, defineTool } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";

const HistoryState = defineState<{ readonly items: readonly string[] }>({
	namespace: "demo.history",
	initial: () => ({ items: [] }),
	forkPolicy: "asOf",
});

const LiveConfigState = defineState<{ readonly mode: string }>({
	namespace: "demo.config",
	initial: () => ({ mode: "standard" }),
	forkPolicy: "current",
});

const EphemeralScratchState = defineState<{ readonly drafts: number }>({
	namespace: "demo.scratch",
	initial: () => ({ drafts: 0 }),
	forkPolicy: "initial",
});

const stepStarted = Promise.withResolvers<void>();
const releaseStep = Promise.withResolvers<void>();

const runStep = defineTool({
	name: "run_step",
	description: "Execute one numbered step.",
	parameters: Type.Object({ label: Type.String() }),
	replay: "safe",
	async execute({ label }, api) {
		if (label === "step-1") {
			stepStarted.resolve();
			await new Promise<void>((resolve, reject) => {
				const onAbort = () => reject(api.signal.reason ?? new Error("Aborted"));
				if (api.signal.aborted) {
					onAbort();
					return;
				}
				api.signal.addEventListener("abort", onAbort, { once: true });
				void releaseStep.promise.then(() => {
					api.signal.removeEventListener("abort", onAbort);
					resolve();
				});
			});
		}
		return { output: [{ type: "text", text: `completed:${label}` }] };
	},
});

const seenUserPromptsPerTurn: string[][] = [];
const scripted = fauxProvider();
scripted.setResponses([
	(ctx) => {
		seenUserPromptsPerTurn.push(ctx.messages.filter((m) => m.role === "user").map((m) => String(m.content)));
		return fauxAssistantMessage([fauxToolCall("run_step", { label: "step-1" }, { id: "s1" })], {
			stopReason: "toolUse",
		});
	},
	(ctx) => {
		seenUserPromptsPerTurn.push(ctx.messages.filter((m) => m.role === "user").map((m) => String(m.content)));
		return fauxAssistantMessage([fauxText("Applied your steering guidance before finishing.")]);
	},
	(ctx) => {
		seenUserPromptsPerTurn.push(ctx.messages.filter((m) => m.role === "user").map((m) => String(m.content)));
		return fauxAssistantMessage([fauxText("Handled queued follow-up after the main reply.")]);
	},
	fauxAssistantMessage([fauxText("Fresh branch reply after reset.")]),
]);

const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const agent = defineAgent({
	name: "steerable-worker",
	model: { provider: model.provider, modelId: model.id },
	tools: [runStep],
});

const runtime = createRuntime({ models, agents: [agent] });
try {
	const conv = await runtime.fromAgent(agent);
	await conv.writeState(HistoryState, { items: ["v1"] });
	await conv.writeState(LiveConfigState, { mode: "standard" });
	await conv.writeState(EphemeralScratchState, { drafts: 3 });

	const primary = await conv.submit({ type: "input", content: "Run step-1." });
	let steerHandle: Awaited<ReturnType<typeof conv.steer>>;
	let followUpHandle: Awaited<ReturnType<typeof conv.followUp>>;
	try {
		await Promise.race([
			stepStarted.promise,
			primary.wait().then((s) => {
				throw new Error(`Primary run settled before step-1 started: ${s.status}`);
			}),
		]);
		steerHandle = await conv.steer("Pivot immediately after step-1.");
		followUpHandle = await conv.followUp("Run this follow-up after you finish.");
	} finally {
		releaseStep.resolve();
	}

	const [primarySettled, steerSettled, followUpSettled] = await Promise.all([
		primary.wait(),
		steerHandle.wait(),
		followUpHandle.wait(),
	]);

	assert.equal(primarySettled.status, "done");
	assert.equal(steerSettled.status, "done");
	assert.equal(followUpSettled.status, "done");
	assert.equal(seenUserPromptsPerTurn.length, 3);
	assert.deepEqual(seenUserPromptsPerTurn[0], ["Run step-1."]);
	assert.deepEqual(seenUserPromptsPerTurn[1], ["Run step-1.", "Pivot immediately after step-1."]);
	assert.deepEqual(seenUserPromptsPerTurn[2], [
		"Run step-1.",
		"Pivot immediately after step-1.",
		"Run this follow-up after you finish.",
	]);

	const parentBeforeReset = (await conv.context()).messages.length;
	const entries = (await conv.entries({ order: "ascending" }, 50)).items;
	const lastEntry = entries.at(-1);
	assert.ok(lastEntry);
	const branchPoint = lastEntry.id;

	await conv.writeState(HistoryState, { items: ["v1", "v2"] });
	await conv.writeState(LiveConfigState, { mode: "strict" });

	const branch = await conv.fork(branchPoint);
	const asOfVal = await branch.readState(HistoryState);
	const currentVal = await branch.readState(LiveConfigState);
	const initialVal = await branch.readState(EphemeralScratchState);

	assert.deepEqual(asOfVal, { items: ["v1"] });
	assert.deepEqual(currentVal, { mode: "strict" });
	assert.deepEqual(initialVal, { drafts: 0 });

	await branch.reset("Carry forward only the approved summary.");
	const afterReset = await branch.prompt("What are we continuing with?");
	assert.equal(afterReset.submission.status, "done");
	assert.ok(afterReset.messages.length < parentBeforeReset);
	assert.equal(afterReset.messages.length, 4);
	assert.equal((await conv.context()).messages.length, parentBeforeReset);

	console.log("Turn user prompts (steer injected before followUp):", seenUserPromptsPerTurn.length);
	console.log("Fork policies:", { asOf: asOfVal, current: currentVal, initial: initialVal });
	console.log("Messages on branch after reset:", afterReset.messages.length);
} finally {
	releaseStep.resolve();
	await runtime.close();
}
