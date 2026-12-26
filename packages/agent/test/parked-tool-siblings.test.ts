import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, defineWorkflow } from "../src/index.ts";

it.each(["failFast", "any"] as const)(
	"cancels remaining siblings when a ToolPark wait uses policy=%s",
	async (policy) => {
		let siblingCancelled = false;
		const failWf = defineWorkflow({
			name: "ff.fail",
			async run() {
				throw new Error("boom");
			},
		});
		const slowWf = defineWorkflow({
			name: "ff.slow",
			async run(wf) {
				wf.signal.addEventListener("abort", () => {
					siblingCancelled = true;
				});
				await wf.waitForSignal("never", [{ signal: "never", key: "k" }]);
				return "never";
			},
		});

		const runtimeHolder: { current?: ReturnType<typeof createRuntime> } = {};
		const parkWaitTool = defineTool({
			name: "wait_pair",
			description: "Starts two runs and waits for a winner",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api) {
				if (!api.wake) {
					const rt = expectPresent(runtimeHolder.current);
					const a = await rt.startWorkflow(failWf, null, { runId: "ff-fail-1" });
					const b = await rt.startWorkflow(slowWf, null, { runId: "ff-slow-1" });
					return { kind: "wait", runIds: [a.runId, b.runId], policy, cancelRemaining: true };
				}
				return {
					output: [{ type: "text", text: JSON.stringify(api.wake) }],
				};
			},
		});

		const scripted = fauxProvider();
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("wait_pair", {})]),
			fauxAssistantMessage([fauxText("Handled failure")]),
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const runtime = createRuntime({
			models,
			workflows: [failWf, slowWf],
			extensions: [defineExtension({ name: "ff-ext", tools: [parkWaitTool] })],
		});
		runtimeHolder.current = runtime;
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const res = await conv.prompt(`Run ${policy}`);
			expect(res.submission.status).toBe("done");
			expect(siblingCancelled).toBe(true);
			expect(await runtime.engine.getRun("ff-slow-1")).toMatchObject({ status: "cancelled" });
		} finally {
			await runtime.close();
		}
	},
);
