import { assertPresent } from "../../../test/expect-present.ts";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxText,
	type AssistantMessage,
	type AssistantMessageEvent,
} from "@tome/ai";
import { expect, it } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import { createRuntime, MemoryConversationStore } from "../src/index.ts";

it("retries mid-stream crashes by default instead of failing the run", async () => {
	const store = new MemoryConversationStore();
	const scripted = fauxProvider();
	const models = createModels();
	const model = scripted.getModel();

	let calls = 0;
	const streamed = Promise.withResolvers<void>();
	models.setProvider({
		...scripted.provider,
		streamSimple(_m, _ctx, opts) {
			calls++;
			if (calls === 1) {
				const partial = fauxAssistantMessage([fauxText("Halfway...")], { stopReason: "pending" });
				const aborted = fauxAssistantMessage([fauxText("Halfway...")], {
					stopReason: "aborted",
					errorMessage: "Killed",
				});
				return {
					async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent> {
						yield { type: "text_delta", contentIndex: 0, delta: "Halfway...", partial };
						streamed.resolve();
						await new Promise<void>((resolve) => {
							if (opts?.signal?.aborted) resolve();
							else opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
						});
						yield { type: "error", reason: "aborted", error: aborted };
					},
					async result(): Promise<AssistantMessage> {
						return aborted;
					},
				} as unknown as ReturnType<typeof scripted.provider.streamSimple>;
			}
			return scripted.provider.streamSimple(_m, _ctx, opts);
		},
	});

	const runtime = createRuntime({ models, store });
	try {
		const conv = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const [user] = await store.appendEntries(conv.id, [
			{ kind: "tome.user", model: [{ role: "user", content: "Hello", timestamp: Date.now() }] },
		]);
		const { activities, close } = createAgentActivities({
			store,
			stream: runtime.stream,
			models: () => models,
			registry: runtime.registry,
		});
		try {
			const ctrl = new AbortController();
			assertPresent(user);
			const attempt1 = activities["turn.callModel"](
				{
					conversationId: conv.id,
					cutoffEntryId: user.id,
					modelProvider: model.provider,
					modelId: model.id,
					attempt: 1,
				},
				{
					runId: "run:default-retry",
					stepKey: "turn:0:model:1",
					attempt: 1,
					signal: ctrl.signal,
					heartbeat() {},
				},
			);
			await streamed.promise;
			await expect
				.poll(async () => (await store.listProgress(conv.id, { runId: "run:default-retry" })).length)
				.toBe(1);
			ctrl.abort(new Error("Crash"));
			await expect(attempt1).rejects.toThrow("Crash");

			const recovered = await activities["turn.callModel"](
				{
					conversationId: conv.id,
					cutoffEntryId: user.id,
					modelProvider: model.provider,
					modelId: model.id,
					attempt: 1,
				},
				{
					runId: "run:default-retry",
					stepKey: "turn:0:model:1",
					attempt: 2,
					signal: new AbortController().signal,
					heartbeat() {},
				},
			);
			expect(recovered.kind).toBe("retryable_error");
		} finally {
			await close();
		}
	} finally {
		await runtime.close();
	}
});
