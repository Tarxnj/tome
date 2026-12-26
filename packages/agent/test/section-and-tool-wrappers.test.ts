import { createModels, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, section, wrapSection, wrapTool } from "../src/index.ts";

it("applies section and tool wrappers and reports a wrapper that changes a section key", async () => {
	const errors: unknown[] = [];
	const base = defineExtension({
		name: "base",
		sections: [section("intro", () => "plain"), section("rules", () => "original")],
		tools: [
			defineTool({
				name: "note",
				parameters: Type.Object({}),
				description: "Original",
				async execute() {
					return { output: [] };
				},
			}),
		],
	});
	const wrappers = defineExtension({
		name: "wrappers",
		wraps: [
			wrapSection("intro", () => section("intro", () => "wrapped")),
			wrapSection("rules", () => section("other", () => "invalid")),
			wrapTool("note", (tool) => ({ ...tool, description: "Wrapped" })),
		],
	});
	const runtime = createRuntime({
		models: createModels(),
		extensions: [base, wrappers],
		onReport: (error) => {
			errors.push(error);
		},
	});
	try {
		const conversation = await runtime.createConversation();
		const agent = await conversation.agent();
		expect(agent.sections.map((s) => s.key)).toEqual(["intro"]);
		expect(agent.tools.find((t) => t.name === "note")?.description).toBe("Wrapped");
		expect(errors.map(String)).toContain("Error: Wrapper renamed rules to other");
		await conversation.configure({ disabledExtensions: ["wrappers"] });
		expect((await conversation.agent()).sections.map((s) => s.key)).toEqual(["intro", "rules"]);
	} finally {
		await runtime.close();
	}
});
