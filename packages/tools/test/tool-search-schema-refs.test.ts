import { createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/core/context";
import { describe, expect, it } from "vitest";
import { createToolSearchExtension, createToolSearchTool } from "../src/search/tool-search.ts";

describe("tool search schema refs", () => {
	it("decodes URI-encoded $ref pointers and avoids prototype traversal in tool_search indexing", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const deferredTool = defineTool({
			name: "encoded_ref_tool",
			description: "Tool with encoded schema ref",
			deferred: true,
			parameters: Type.Unsafe({
				type: "object",
				$defs: {
					"my target": {
						type: "object",
						properties: {
							quantum_flux_field: { type: "string", description: "Unique encoded definition term" },
						},
					},
				},
				properties: {
					payload: { $ref: "#/$defs/my%20target" },
					proto: { $ref: "#/constructor" },
				},
			}),
			async execute() {
				return { output: [{ type: "text", text: "ok" }] };
			},
		});

		const ext = defineExtension({ name: "deferred", tools: [deferredTool] });
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("tool_search", { query: "quantum_flux_field" }, { id: "s1" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Found it."),
		]);

		const runtime = createRuntime({ models, extensions: [ext, createToolSearchExtension()] });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const res = await conv.prompt("Find quantum_flux_field");
			expect(res.submission.status).toBe("done");
			const entries = await conv.entries({}, 20);
			const toolResults = entries.items.filter(ToolResultEntry.is);
			const text = JSON.stringify(toolResults);
			expect(text).toContain("encoded_ref_tool");
		} finally {
			await runtime.close();
		}
	});

	it("handles direct cyclic parameter schemas in tool_search without stack overflow", async () => {
		const cyclic: Record<string, unknown> = { type: "object", properties: {} };
		(cyclic.properties as Record<string, unknown>).self = cyclic;
		(cyclic.properties as Record<string, unknown>).nebula_token = {
			type: "string",
			description: "Direct cycle searchable field",
		};

		const cyclicTool = defineTool({
			name: "cyclic_schema_tool",
			description: "Tool with direct object cycle in parameters",
			deferred: true,
			parameters: Type.Unsafe(cyclic),
			async execute() {
				return { output: [{ type: "text", text: "ok" }] };
			},
		});

		const search = createToolSearchTool();
		const res = await search.execute(
			{ query: "nebula_token" },
			{
				agent: async () => ({
					callable: [],
					deferred: [cyclicTool],
					extensions: [],
				}),
			} as never,
			context,
		);
		expect("details" in res ? res.details : undefined).toEqual({ loaded: ["cyclic_schema_tool"] });
	});
});
