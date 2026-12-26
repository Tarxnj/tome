import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { createRegistry, createRuntime, defineExtension, defineTool } from "../src/index.ts";

it.each(["wake", "cancel", "gate"])(
	"keeps the original namespace on nested %s after a registry change",
	async (action) => {
		const registry = createRegistry();
		const observed: string[] = [];
		const parked = Promise.withResolvers<string>();
		const install = (group: string) =>
			registry.install(
				defineExtension({
					name: "connector",
					namespace: { name: group, description: "Notes" },
					tools: [
						defineTool({
							name: "read",
							description: "Read a note",
							callers: ["tools"],
							parameters: Type.Object({}),
							async execute(_, api) {
								observed.push(group);
								if (group === "notes" && !api.wake)
									return { kind: "sleep", signals: [{ signal: "ok", key: "one" }] };
								return {};
							},
							async cancel() {
								observed.push(`cancel ${group}`);
							},
						}),
					],
				}),
			);
		install("notes");
		registry.install(
			defineExtension({
				name: "driver",
				hooks: {
					beforeTool(call, api) {
						if (action === "gate" && call.name === "read" && !api.wake)
							return { kind: "sleep", sleep: { signals: [{ signal: "ok", key: "one" }] } };
						return undefined;
					},
				},
				tools: [
					defineTool({
						name: "review",
						description: "Review notes",
						parameters: Type.Object({}),
						async execute(_, api, context) {
							const result = await api.executeTool("read", {}, context, { namespace: "notes", key: "one" });
							observed.push(result.diagnostics[0]?.code ?? "success");
							return {};
						},
					}),
				],
			}),
		);
		const provider = fauxProvider();
		const selected = provider.getModel();
		const models = createModels();
		models.setProvider(provider.provider);
		provider.setResponses([fauxAssistantMessage([fauxToolCall("review", {})]), fauxAssistantMessage("done")]);
		const runtime = createRuntime({ registry, models });
		runtime.subscribe((event) => {
			if (event.type === "tool_parked" && event.parentRunId) parked.resolve(event.runId);
		});
		try {
			const chat = await runtime.createConversation({
				agent: { model: { provider: selected.provider, modelId: selected.id } },
			});
			const turn = chat.prompt("review");
			const child = await parked.promise;
			install("other");
			if (action === "cancel") await chat.abort();
			else await runtime.sendSignal(child, "ok", "one", true);
			await turn;
			expect(observed).toEqual(
				action === "cancel" ? ["notes"] : action === "gate" ? ["tool_unavailable"] : ["notes", "tool_unavailable"],
			);
		} finally {
			await runtime.close();
		}
	},
);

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
