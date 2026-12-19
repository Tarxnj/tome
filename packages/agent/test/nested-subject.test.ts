import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime, defineTool, type NestedToolExecutionResult } from "../src/index.ts";

it("captures only admitted nested targets, keeps failed calls and reuses the saved subject", async () => {
	const results: NestedToolExecutionResult[] = [];
	const reported: string[] = [];
	const projected: string[] = [];
	const models = createModels();
	const provider = fauxProvider();
	models.setProvider(provider.provider);
	const { provider: name, id: modelId } = provider.getModel();
	const target = defineTool({
		name: "target",
		description: "Find one row",
		parameters: Type.Object({ id: Type.String() }),
		subject(args) {
			const id = args.id;
			projected.push(id);
			if (id === "throw") throw new Error("sensitive field");
			if (id === "invalid") return { id: Number.NaN };
			if (id === "limit" || id === "large") return { id: "x".repeat(id === "limit" ? 1015 : 1016) };
			return { id };
		},
		async execute(args) {
			const id = args.id;
			args.id = "mutated";
			if (id === "failure") throw new Error("No matching row");
			return { output: [{ type: "text", text: "found" }] };
		},
	});
	const driver = defineTool({
		name: "list",
		description: "List rows",
		parameters: Type.Object({}),
		async execute(_, api, ctx) {
			for (const id of ["first", "first", "failure", "limit", "large", "throw", "invalid", "deny"]) {
				results.push(await api.executeTool("target", { id }, ctx, { key: id }));
			}
			results.push(await api.executeTool("target", {}, ctx));
			return {};
		},
	});
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("target", { id: "direct" })]),
		fauxAssistantMessage([fauxToolCall("list", {})]),
		fauxAssistantMessage("done"),
	]);
	const runtime = createRuntime({
		models,
		onReport(_error, info) {
			if (info.kind === "extension_error" && info.hook) reported.push(info.hook);
		},
		extensions: [
			{
				name: "records",
				tools: [target, driver],
				hooks: {
					beforeTool(call) {
						if (call.arguments.id === "deny") return { kind: "block", reason: "private" };
						return undefined;
					},
				},
			},
		],
	});
	try {
		const conv = await runtime.createConversation({ agent: { model: { provider: name, modelId } } });
		await conv.prompt("List records");
		expect(projected).toEqual(["first", "failure", "limit", "large", "throw", "invalid"]);
		expect(results).toHaveLength(9);
		expect(results[0]?.subject).toEqual({ id: "first" });
		expect(results[1]).toEqual(results[0]);
		expect(results[2]).toMatchObject({ subject: { id: "failure" }, isError: true });
		expect(JSON.stringify(results[3]?.subject)).toHaveLength(1024);
		for (const result of results.slice(4, 7)) {
			expect(result.subject).toBeUndefined();
			expect(result.isError).toBe(false);
			expect(result.diagnostics).toContainEqual(
				expect.objectContaining({ severity: "warn", code: "subject_dropped" }),
			);
			expect(JSON.stringify(result)).not.toContain("sensitive field");
		}
		expect(reported.filter((hook) => hook === "subject")).toHaveLength(3);
		for (const result of results.slice(7)) expect(result.subject).toBeUndefined();
	} finally {
		await runtime.close();
	}
});
