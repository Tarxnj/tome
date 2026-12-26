import { createModels, fauxAssistantMessage } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

it("ignores late nested tool events from the previous run in a conversation view", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const chat = await runtime.createConversation();
		const runId = "current";
		const conversationId = chat.id;
		runtime.stream.publish({ type: "run_start", conversationId, runId });
		for (const parentRunId of ["previous", runId]) {
			runtime.stream.publish({
				type: "tool_start",
				conversationId,
				runId: `nested-${parentRunId}`,
				parentRunId,
				parentCallId: "wrapper",
				callId: "local",
				name: "read",
			});
		}
		const watch = await chat.watchView({ pollIntervalMs: 0 });
		expect(watch.value.live.tools.map((tool) => tool.parentRunId)).toEqual([runId]);
		await watch.stop();
	} finally {
		await runtime.close();
	}
});

it("keeps attempt progress separate from a concurrent summary and ignores old frames", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const chat = await runtime.createConversation();
		const current = { conversationId: chat.id, runId: "new" };
		const summary = { conversationId: chat.id, runId: "summary", reason: "threshold" } as const;
		const read = async () => {
			const watch = await chat.watchView({ pollIntervalMs: 0 });
			await watch.stop();
			return watch.value.live;
		};
		const emit = runtime.stream.publish.bind(runtime.stream);
		const partial = fauxAssistantMessage("old answer");
		const retry = { attempt: 1, retryAt: Date.now() + 3000 };
		emit({ type: "run_start", ...current });
		emit({ type: "compaction_start", ...summary, blocking: false });
		emit({ type: "assistant_event", ...current, seq: 1, event: { type: "start", partial } });
		emit({ type: "retry_scheduled", ...current, ...retry, error: "private provider details" });
		emit({ type: "compaction_retry", ...summary, retryAt: retry.retryAt });
		emit({ type: "retry_scheduled", ...current, runId: "old", attempt: 9, retryAt: 0, error: "obsolete" });
		emit({ type: "turn_start", ...current, runId: "old", turn: 1 });
		const compaction = { mode: "background", runId: summary.runId, retryAt: retry.retryAt };
		expect(await read()).toEqual({ tools: [], runId: current.runId, retry, compaction });
		emit({
			type: "assistant_event",
			...current,
			seq: 1,
			event: { type: "thinking_start", contentIndex: 0, partial },
		});
		expect(await read()).toEqual({
			tools: [],
			runId: current.runId,
			generation: partial,
			thinkingActive: true,
			compaction,
		});
		emit({ type: "run_end", ...current, summary: { runId: current.runId, status: "done", turns: 1 } });
		emit({ type: "compaction_end", ...summary, runId: "old-summary" });
		expect(await read()).toEqual({ tools: [], compaction });
		emit({ type: "compaction_end", ...summary });
		expect(await read()).toEqual({ tools: [] });
	} finally {
		await runtime.close();
	}
});
