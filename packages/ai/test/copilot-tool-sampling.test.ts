import { expect, test } from "vitest";
import { Type } from "typebox";
import { applyCatalogMetadata } from "../catalog/metadata.ts";
import { stream } from "../src/api/openai/responses.ts";
import { hasApi } from "../src/model-registry.ts";
import { getBuiltinModels } from "../src/providers/all.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

test.each(["anthropic-messages", "openai-responses"] as const)(
	"Copilot catalog generation and bundled data enable strict tools for %s",
	(api) => {
		const models = getBuiltinModels("github-copilot").filter((model) => model.api === api);
		expect(models.length).toBeGreaterThan(0);
		for (const model of models) {
			const generated = structuredClone(model);
			applyCatalogMetadata(generated);
			const property = api === "anthropic-messages" ? "supportsStrictTools" : "supportsStrictMode";
			expect(model.compat).toHaveProperty(property, true);
			expect(generated.compat).toHaveProperty(property, true);
		}
	},
);

for (const model of getBuiltinModels("github-copilot")) {
	if (!hasApi(model, "openai-responses")) continue;
	test.each([false, true])(
		`Copilot ${model.id} sends an explicit tool sampling policy, constrained=%s`,
		async (constrained) => {
			let payload: unknown;
			const result = await stream(
				model,
				normalizeContext({
					messages: [{ role: "user", content: "List matching entries.", timestamp: 1 }],
					tools: [
						{
							name: "list",
							description: "List entries",
							parameters: Type.Object({ path: Type.String(), count: Type.Optional(Type.Integer()) }),
							...(constrained
								? { constrainedSampling: { type: "json_schema" as const, strict: "prefer" as const } }
								: {}),
						},
					],
				}),
				{
					apiKey: "offline",
					env: {},
					onPayload: (value) => {
						payload = value;
					},
					fetch: async () =>
						new Response(
							'data: {"type":"response.completed","response":{"id":"sampling-result","status":"completed"}}\n\n',
							{ headers: { "content-type": "text/event-stream" } },
						),
				},
			).result();
			expect(result.stopReason).toBe("stop");
			const tools = [
				{
					type: "function",
					name: "list",
					strict: constrained,
					parameters: { required: constrained ? ["path", "count"] : ["path"] },
				},
			];
			if (model.compat?.supportsAdditionalTools) {
				expect(payload).toMatchObject({
					input: [{ type: "additional_tools", role: "developer", tools }, { role: "user" }],
				});
				expect(payload).not.toHaveProperty("tools");
			} else expect(payload).toMatchObject({ tools });
		},
	);
}
