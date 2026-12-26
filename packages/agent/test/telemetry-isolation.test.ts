import { it, expect, vi } from "vitest";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { NOOP_TELEMETRY_CONTEXT, NOOP_TELEMETRY_METRICS, type TelemetryContext } from "@tome/telemetry";
import { createRuntime, defineAgent, MemoryConversationStore } from "../src/index.ts";

it.each(["startSpan", "setAttributes", "extract", "counter", "record", "end"])(
	"a broken %s diagnostic cannot drop, retry or reject a committed input",
	async (operation) => {
		const failure = new Error("trace unavailable");
		const fail = (): never => {
			throw failure;
		};
		const telemetry: TelemetryContext = {
			propagation: {
				inject: () => ({ root: "admitted" }),
				extract: () => (operation === "extract" ? fail() : telemetry),
			},
			metrics: {
				...NOOP_TELEMETRY_METRICS,
				...(operation === "counter" && { counter: fail }),
				...(operation === "record" && { histogram: () => ({ record: fail }) }),
			},
			async startSpan(_info, run) {
				if (operation === "startSpan") fail();
				const output = await run({
					...NOOP_TELEMETRY_CONTEXT,
					...(operation === "setAttributes" && { setAttributes: fail }),
				});
				if (operation === "end") fail();
				return output;
			},
		};
		const script = fauxProvider();
		script.setResponses([fauxAssistantMessage("Once")]);
		const models = createModels();
		models.setProvider(script.provider);
		const model = script.getModel();
		const agent = defineAgent({ name: "one", model: { provider: model.provider, modelId: model.id } });
		const store = new MemoryConversationStore();
		const admit = vi.spyOn(store, "admitSubmission");
		const reports: unknown[] = [];
		const runtime = createRuntime({
			models,
			store,
			ownsStore: true,
			telemetry,
			onReport: (error) => reports.push(error),
		});
		try {
			const { answer } = await runtime.run(agent, "Deliver once");
			expect(answer?.content).toEqual([{ type: "text", text: "Once" }]);
			expect(admit).toHaveBeenCalledTimes(1);
			expect(reports).toContain(failure);
		} finally {
			await runtime.close();
		}
	},
);
