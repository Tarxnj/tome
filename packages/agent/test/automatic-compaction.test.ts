import { createModels, fauxAssistantMessage, fauxProvider, getCurrentTools, Type } from "@tome/ai";
import { expect, it, onTestFinished } from "vitest";
import {
	createRuntime,
	defineExtension,
	entryId,
	ReplayTestEngine,
	resolveSettings,
	defineTool,
} from "../src/index.ts";
import { CONTEXT_COMPACTION_ID } from "../src/execution/workflow-steps.ts";

it("scales only omitted token thresholds to the chosen model", () => {
	const small = resolveSettings(undefined, 8_192).compaction;
	expect(small).toMatchObject({ reserveTokens: 1048, backgroundTokens: 2097 });
	expect(
		resolveSettings({ compaction: { reserveTokens: 16_384, backgroundTokens: 0 } }, 8192).compaction,
	).toMatchObject({ reserveTokens: 16_384, backgroundTokens: 0 });
	expect(resolveSettings({ compaction: { reserveTokens: 64 } }, 8192).compaction).toMatchObject({
		reserveTokens: 64,
		backgroundTokens: 2097,
	});
	for (const window of [0, 128_000, 200_000])
		expect(resolveSettings(undefined, window).compaction).toEqual(resolveSettings().compaction);
});

it("avoids a summary for a short chat after routing to a small model", async () => {
	const models = createModels();
	const source = fauxProvider({ models: [{ id: "wide" }, { id: "desk", contextWindow: 8192, maxTokens: 1024 }] });
	models.setProvider(source.provider);
	const provider = source.getModel().provider;
	const calls: string[] = [];
	source.setResponses(
		Array.from({ length: 3 }, () => (request) => {
			calls.push(JSON.stringify(request.messages).includes("<conversation>") ? "summary" : "answer");
			return fauxAssistantMessage("Done");
		}),
	);
	const runtime = createRuntime({
		models,
		extensions: [defineExtension({ name: "route", hooks: { selectModel: () => ({ provider, modelId: "desk" }) } })],
	});
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({
		agent: { model: { provider, modelId: "wide" }, compaction: { keepRecentTokens: 1 } },
	});
	await chat.prompt("What time?");
	await chat.prompt("And tomorrow?");
	await chat.waitForIdle();
	expect(calls).toEqual(["answer", "answer"]);
});

it("intersects model tool selections before saving the prompt and counting tokens", async () => {
	const models = createModels();
	const source = fauxProvider();
	models.setProvider(source.provider);
	const model = source.getModel();
	const offers: string[][] = [];
	source.setResponses(
		Array.from({ length: 3 }, () => (request) => {
			offers.push(getCurrentTools(request.messages).map((tool) => tool.name));
			return fauxAssistantMessage("Ready");
		}),
	);
	const tools = ["alpha", "bravo", "charlie"].map((name) =>
		defineTool({ name, description: name, parameters: Type.Object({}), execute: async () => ({}) }),
	);
	const first = defineExtension({ name: "first", tools, hooks: { selectTools: () => ["bravo", "alpha", "missing"] } });
	const seen: string[][] = [];
	const second = defineExtension({
		name: "second",
		hooks: {
			selectTools: ({ tools }) => {
				seen.push(tools.map((tool) => tool.name));
				return ["charlie", "bravo", "bravo"];
			},
		},
	});
	let hidden: boolean | undefined;
	const gate = defineExtension({
		name: "gate",
		hooks: {
			selectTools() {
				if (hidden === undefined) return undefined;
				if (hidden) return [];
				throw new Error("Unavailable");
			},
		},
	});
	const runtime = createRuntime({ models, extensions: [first, second, gate] });
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	await chat.prompt("Hello");
	expect(seen).toEqual([["alpha", "bravo"]]);
	expect(offers).toEqual([["bravo"]]);
	const history = (await chat.snapshot()).entries.flatMap((row) => row.model ?? []);
	expect(getCurrentTools(history).map((tool) => tool.name)).toEqual(["bravo"]);
	expect((await chat.agent()).callable.map((tool) => tool.name)).toEqual(["alpha", "bravo", "charlie"]);
	hidden = true;
	await chat.prompt("Hide tools");
	hidden = undefined;
	await chat.prompt("Restore tools");
	hidden = false;
	const rejected = await chat.submit({ type: "input", content: "Unavailable" });
	expect((await rejected.wait()).settlement).toMatchObject({ status: "unanswered", reason: "failed" });
	expect(offers).toEqual([["bravo"], [], ["bravo"]]);
	expect(source.state.callCount).toBe(3);
});

async function routed(mode: string) {
	const models = createModels();
	const configured = { provider: "base", modelId: "standard" };
	const selected = { provider: "route", modelId: "small" };
	const requests: string[] = [];
	for (const ref of [configured, selected]) {
		const provider = fauxProvider({
			provider: ref.provider,
			api: ref.provider,
			models: [{ id: ref.modelId, contextWindow: 128 }],
		});
		provider.setResponses(
			Array.from({ length: 3 }, () => (request) => {
				const summary = JSON.stringify(request.messages).includes("<conversation>");
				requests.push(ref.provider + (summary ? " summary" : " answer"));
				return mode === "overflow" && requests.length === 1
					? fauxAssistantMessage("", { stopReason: "error", errorMessage: "Context window exceeded" })
					: fauxAssistantMessage(summary ? "Saved context" : "Answer");
			}),
		);
		models.setProvider(provider.provider);
	}
	const runtime = createRuntime({
		models,
		engine: new ReplayTestEngine({ replayOnEveryStep: true }),
		ownsEngine: true,
		extensions: [defineExtension({ name: "routing", hooks: { selectModel: () => selected } })],
	});
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({
		agent: {
			model: configured,
			compaction: { keepRecentTokens: 1, reserveTokens: 16, backgroundTokens: mode === "background" ? 48 : 0 },
		},
	});
	const content = "x".repeat(mode === "blocking" ? 450 : mode === "background" ? 280 : 20);
	await (
		await chat.submit({
			type: "write",
			entry: {
				kind: "history",
				model: [{ role: "user", content, timestamp: 1 }],
				...(mode === "forward" ? { head: entryId(2) } : {}),
			},
		})
	).wait();
	return { configured, requests, runtime, chat };
}

it.each(["blocking", "background", "overflow"])(
	"keeps the selected provider for %s compaction across replay",
	async (mode) => {
		const { configured, requests, chat, runtime } = await routed(mode);
		const child = Promise.withResolvers<string>();
		chat.subscribe((event) => {
			if (event.type === "compaction_start") child.resolve(event.runId);
		});
		await expect(chat.prompt("next")).resolves.toMatchObject({ submission: { status: "done" } });
		await runtime.engine.waitForRun(await child.promise);
		expect(requests.filter((request) => request.endsWith("summary"))).toEqual(["route summary"]);
		expect(requests.filter((request) => request.endsWith("answer"))).toHaveLength(mode === "overflow" ? 2 : 1);
		expect((await chat.agent()).model).toEqual(configured);
	},
);

it.each(["ordinary", "forward"])("counts a replacement in %s history before sending the next request", async (mode) => {
	const { requests, chat } = await routed(mode);
	await chat.prompt("first");
	const original = (await chat.context()).entries.find((entry) => entry.kind === "history");
	if (!original) throw new Error("Missing history entry");
	const edit = await chat.submit({
		type: "write",
		entry: {
			kind: "correction",
			edits: [
				{
					target: original.id,
					action: "replace",
					messages: [{ role: "user", content: "x".repeat(450), timestamp: 2 }],
				},
			],
		},
	});
	expect((await edit.wait()).status).toBe("done");
	await chat.prompt("next");
	expect(requests).toEqual(["route answer", "route summary", "route answer"]);
});

it("uses the saved model for automatic compaction inputs created before routing", async () => {
	const { requests, chat, runtime } = await routed("legacy");
	await (
		await chat.submit({
			type: "write",
			entry: { kind: "history", model: [{ role: "user", content: "new", timestamp: 2 }] },
		})
	).wait();
	await runtime.engine.startRun({
		runId: "legacy",
		workflow: CONTEXT_COMPACTION_ID,
		input: { conversationId: chat.id, blocking: true, reason: "threshold" },
	});
	await expect(runtime.engine.waitForRun("legacy")).resolves.toMatchObject({
		status: "completed",
		value: { status: "compacted" },
	});
	expect(requests).toEqual(["base summary"]);
});

it("lets a reasoning model finish a summary larger than the context reserve", async () => {
	const models = createModels();
	const provider = fauxProvider({
		models: [{ id: "long", reasoning: true, contextWindow: 200_000, maxTokens: 65_536 }],
	});
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const runtime = createRuntime({ models });
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({
		agent: {
			model: { provider: model.provider, modelId: model.id },
			thinkingLevel: "high",
			compaction: { keepRecentTokens: 1, reserveTokens: 4096 },
		},
	});
	const limits: (number | undefined)[] = [];
	provider.setResponses([
		fauxAssistantMessage("A decision worth remembering"),
		(_request, options) => {
			limits.push(options?.maxTokens);
			return (options?.maxTokens ?? model.maxTokens) < 15_000
				? fauxAssistantMessage("partial", { stopReason: "length" })
				: fauxAssistantMessage("Final summary");
		},
	]);
	await chat.prompt("Record our decision");
	await expect(chat.compact()).resolves.toMatchObject({ status: "completed", value: { status: "compacted" } });
	expect(limits).toEqual([undefined]);
});
