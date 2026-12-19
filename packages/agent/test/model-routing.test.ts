import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime, defineExtension } from "../src/index.ts";

it("routes one model request through a trusted extension without changing the conversation default", async () => {
	const usual = fauxProvider({ deferred: { pollAfterMs: 1 } });
	const alternate = fauxProvider({
		provider: "alternate",
		api: "alternate",
		deferred: { pendingFetches: 1, pollAfterMs: 1 },
	});
	const models = createModels();
	for (const p of [usual, alternate]) {
		p.setResponses([fauxAssistantMessage("done")]);
		models.setProvider(p.provider);
	}
	const initial = { provider: usual.getModel().provider, modelId: usual.getModel().id };
	const answered: string[] = [];
	const selected: string[] = [];
	const runtime = createRuntime({
		models,
		settings: { stream: { deferred: true } },
		extensions: [
			defineExtension({
				name: "router",
				hooks: {
					selectModel({ messages, model }) {
						selected.push(model.provider);
						const last = messages.findLast((m) => m.role === "user");
						if (last?.content === "special") return { provider: "alternate", modelId: alternate.getModel().id };
						if (last?.content === "missing") return { provider: "alternate", modelId: "unknown" };
						if (last?.content === "blocked") throw new Error("No approved route.");
						return undefined;
					},
					afterResponse(message) {
						answered.push(message.provider);
					},
				},
			}),
		],
	});
	try {
		const chat = await runtime.createConversation({ agent: { model: initial } });
		expect((await chat.prompt("special")).submission.status).toBe("done");
		expect(alternate.state.callCount).toBe(1);
		expect(alternate.state.deferredFetchCount).toBeGreaterThan(0);
		expect(usual.state.callCount).toBe(0);
		expect((await chat.agent()).model).toEqual(initial);
		expect((await chat.prompt("regular")).submission.status).toBe("done");
		expect(answered).toEqual(["alternate", initial.provider]);
		expect((await (await chat.submit({ type: "input", content: "missing" })).wait()).settlement).toMatchObject({
			status: "unanswered",
			reason: "no_model",
		});
		const blocked = await chat.submit({ type: "input", content: "blocked" });
		expect((await blocked.wait()).settlement).toMatchObject({ status: "unanswered", reason: "failed" });
		expect(selected).toEqual(Array(4).fill(initial.provider));
		expect(usual.state.callCount).toBe(1);
		expect(alternate.state.callCount).toBe(1);
	} finally {
		await runtime.close();
	}
});
