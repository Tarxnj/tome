import { createModels, Type } from "@tome/ai";
import { expect, it } from "vitest";
import {
	createRuntime,
	describePrompt,
	defineExtension,
	defineTool,
	section,
	wrapSection,
	wrapTool,
} from "../src/index.ts";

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
		const observation = describePrompt(
			[
				{
					role: "system",
					timestamp: 1,
					content: "Host note",
					sections: { "system:0": "Reserved name", intro: "wrapped" },
					toolsAdded: [{ name: "note", description: "Wrapped", parameters: { type: "object" } }],
				},
			],
			agent,
		);
		expect(observation.sections.map((s) => s.key)).toEqual(["system:0_", "system:0", "intro"]);
		expect(observation.extensions.find((e) => e.name === "wrappers")?.wraps).toEqual([
			{ kind: "section", target: "intro" },
			{ kind: "tool", target: "note" },
		]);
		expect(observation.tools[0]?.extension).toBe("wrappers");
		expect(observation.sections.find((item) => item.key === "intro")?.extension).toBe("wrappers");
		await conversation.configure({ disabledExtensions: ["wrappers"] });
		expect((await conversation.agent()).sections.map((s) => s.key)).toEqual(["intro", "rules"]);
	} finally {
		await runtime.close();
	}
});
