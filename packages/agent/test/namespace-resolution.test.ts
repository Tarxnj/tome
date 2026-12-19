import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { createRegistry, createRuntime, defineExtension, defineTool } from "../src/index.ts";

it("scopes nested calls, gates the registered tool and reuses its keyed result after removal", async () => {
	const events: string[] = [];
	const calls: string[] = [];
	const results: unknown[] = [];
	const read = (name: string) =>
		defineTool({
			name,
			description: "Read notes",
			parameters: Type.Object({}),
			callers: ["tools"],
			structuredOutputSchema: Type.String(),
			async execute() {
				calls.push(name);
				return { output: [], structuredOutput: name };
			},
		});
	const namespace = { name: "notes", description: "Project notes" };
	const registry = createRegistry();
	const driver = defineTool({
		name: "review",
		description: "Review notes",
		parameters: Type.Object({}),
		async execute(_, api, ctx) {
			const request = () => api.executeTool("readNote", {}, ctx, { namespace: "notes", key: "shared" });
			const first = await request();
			results.push(first.structuredOutput, first.structured);
			registry.uninstall("project");
			results.push((await request()).structuredOutput);
			const missing = await api.executeTool("readNote", {}, ctx, { namespace: "notes" });
			results.push(missing.diagnostics[0]?.code);
			const mismatch = await api.executeTool("readNote", {}, ctx, { namespace: "other", key: "shared" }).then(
				() => false,
				(error: unknown) => error instanceof Error && error.message.includes("key"),
			);
			results.push(mismatch);
			return { output: [] };
		},
	});
	registry.install(defineExtension({ name: "project", namespace, tools: [read("read_note")] }));
	registry.install(
		defineExtension({ name: "other", namespace: { ...namespace, name: "other" }, tools: [read("readNote")] }),
	);
	registry.install(
		defineExtension({
			name: "driver",
			tools: [driver],
			hooks: {
				beforeTool(call) {
					events.push(call.name);
				},
			},
		}),
	);
	const provider = fauxProvider();
	const selected = provider.getModel();
	const models = createModels();
	models.setProvider(provider.provider);
	provider.setResponses([fauxAssistantMessage([fauxToolCall("review", {})]), fauxAssistantMessage("done")]);
	const runtime = createRuntime({ registry, models });
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: selected.provider, modelId: selected.id } },
		});
		await chat.prompt("review");
		expect(calls).toEqual(["read_note"]);
		expect(results).toEqual(["read_note", true, "read_note", "tool_unavailable", true]);
		expect(events).toEqual(["review", "read_note"]);
	} finally {
		await runtime.close();
	}
});

it("keeps the first namespace deadline when another connector declares the same name", async () => {
	const registry = createRegistry();
	const provider = fauxProvider();
	const selected = provider.getModel();
	const models = createModels();
	models.setProvider(provider.provider);
	const results: string[] = [];
	registry.install({
		name: "pending",
		namespaces: [{ name: "docs", description: "Library", pending: true }],
		tools: [
			defineTool({
				name: "search",
				description: "Search the library",
				parameters: Type.Object({}),
				async execute(_, api, context) {
					const result = await api.executeTool("find", {}, context, { namespace: "docs" });
					results.push(result.diagnostics[0]?.code ?? "missing diagnostic");
					return { output: [] };
				},
			}),
		],
	});
	provider.setResponses([fauxAssistantMessage([fauxToolCall("search", {})]), fauxAssistantMessage("done")]);
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	const runtime = createRuntime({ registry, models });
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: selected.provider, modelId: selected.id } },
		});
		const turn = chat.prompt("look for a document");
		await vi.advanceTimersByTimeAsync(30_000);
		registry.install({ name: "independent" });
		registry.install({
			name: "another",
			namespace: { name: "docs", description: "Second connector", pending: false },
		});
		await vi.advanceTimersByTimeAsync(29_999);
		expect(results).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(results).toEqual(["tool_unavailable"]);
		await turn;
	} finally {
		vi.useRealTimers();
		await runtime.close();
	}
});
