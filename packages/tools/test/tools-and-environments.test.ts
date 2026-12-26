import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { getOrThrow, NodeExecutionEnv } from "@tome/environments";
import { createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { describe, expect, it } from "vitest";
import { CodingTools, createCodemodeExtension, createToolSearchExtension } from "../src/index.ts";

describe("Tools, environments, tool-search, and codemode integration", () => {
	it("runs CodingTools through NodeExecutionEnv", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-tools-"));
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const env = new NodeExecutionEnv({ cwd });

		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: "note.txt", content: "hello tome\n" }, { id: "t1" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage(
				[fauxToolCall("edit", { path: "note.txt", edits: [{ oldText: "hello", newText: "hi" }] }, { id: "t2" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxToolCall("bash", { command: "cat note.txt" }, { id: "t3" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage([fauxToolCall("read", { path: "note.txt" }, { id: "t4" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("All done.")]),
		]);

		const runtime = createRuntime({
			models,
			extensions: [CodingTools],
			env,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const result = await conv.prompt("Write, edit, shell-read, and read note.txt");
			expect(result.submission.status).toBe("done");
			expect(getOrThrow(await env.readTextFile("note.txt", context))).toBe("hi tome\n");

			const toolEntries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			const msgs = toolEntries.flatMap((e) => e.model ?? []);
			expect(msgs).toHaveLength(4);
			expect(msgs.every((m) => m.role === "toolResult" && !m.isError)).toBe(true);
		} finally {
			await runtime.close();
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		}
	});

	it("discovers deferred tools via tool_search and unlocks them on the next turn", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const seen: string[] = [];
		const secretTool = defineTool({
			name: "weather_forecast",
			description: "Get the current weather forecast for a city.",
			parameters: Type.Object({ city: Type.String() }),
			deferred: true,
			replay: "safe",
			async execute({ city }) {
				seen.push(city);
				return { output: [{ type: "text", text: `Sunny in ${city}` }] };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("tool_search", { query: "weather city" }, { id: "s1" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage([fauxToolCall("weather_forecast", { city: "Toronto" }, { id: "w1" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("It is sunny in Toronto."),
		]);

		const runtime = createRuntime({
			models,
			extensions: [createToolSearchExtension(), defineExtension({ name: "weather", tools: [secretTool] })],
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const result = await conv.prompt("Check Toronto weather");
			expect(result.submission.status).toBe("done");
			expect(result.answer?.content).toEqual([{ type: "text", text: "It is sunny in Toronto." }]);
			expect(seen).toEqual(["Toronto"]);
			const messages = (await conv.entries({ order: "ascending" })).items.flatMap((entry) => entry.model ?? []);
			const declarations = messages.flatMap((message) =>
				message.role === "system" && message.toolsAdded ? [message.toolsAdded.map((tool) => tool.name)] : [],
			);
			expect(declarations).toEqual([["tool_search"], ["weather_forecast"]]);
			expect(messages.filter((message) => message.role === "toolResult")).toMatchObject([
				{ toolName: "tool_search", isError: false },
				{ toolName: "weather_forecast", isError: false, content: [{ type: "text", text: "Sunny in Toronto" }] },
			]);
		} finally {
			await runtime.close();
		}
	});

	it("runs QuickJS codemode scripts with nested tool calls and asOf persisted store", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const multiply = defineTool({
			name: "multiply",
			description: "Multiply two numbers",
			subject: ({ x, y }) => ({ factors: [x, y] }),
			parameters: Type.Object({ x: Type.Number(), y: Type.Number() }),
			structuredOutputSchema: Type.Number(),
			callers: ["tools"],
			replay: "safe",
			async execute({ x, y }) {
				return { structuredOutput: x * y };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{ code: 'const v = await tools.multiply({ x: 6, y: 7 }); store("ans", v); return v;' },
						{ id: "cm1" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxToolCall("codemode", { code: 'return `saved=${load("ans")}`;' }, { id: "cm2" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Computed 42."),
		]);

		const runtime = createRuntime({
			models,
			extensions: [createCodemodeExtension({ models: false }), defineExtension({ name: "math", tools: [multiply] })],
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const result = await conv.prompt("Compute 6*7 and remember it");
			expect(result.submission.status).toBe("done");
			const toolEntries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(toolEntries).toHaveLength(2);
			expect(expectPresent(toolEntries[0]).model?.[0]).toMatchObject({
				details: { calls: [{ name: "multiply", subject: { factors: [6, 7] } }] },
			});
			const secondText = expectPresent(toolEntries[1]).model?.[0];
			expect(
				secondText?.role === "toolResult" &&
					secondText.content.map((c) => (c.type === "text" ? c.text : "")).join(""),
			).toContain("saved=42");
		} finally {
			await runtime.close();
		}
	});
});
