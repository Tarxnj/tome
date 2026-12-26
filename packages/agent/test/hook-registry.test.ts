import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createRegistry, createRuntime, defineExtension, defineTool } from "../src/index.ts";

it("keeps the hook registry live when the durable workflow bridge augments onYield", async () => {
	const registry = createRegistry();
	let registered = false;
	registry.install(
		defineExtension({
			name: "install-later",
			hooks: {
				onYield(_answer, api) {
					expect(api.runWorkflow).toBeTypeOf("function");
					registry.install(defineExtension({ name: "late-extension" }));
					registered = api.registry.extension("late-extension") !== undefined;
				},
			},
		}),
	);
	const scripted = fauxProvider();
	scripted.setResponses([fauxAssistantMessage("done")]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const runtime = createRuntime({ models, registry });
	try {
		const conversation = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		expect((await conversation.prompt("answer")).submission.status).toBe("done");
		expect(registered).toBe(true);
	} finally {
		await runtime.close();
	}
});

it("accepts file paths for untagged sections and validates XML tag names", () => {
	const registry = createRegistry();
	const path = { key: "guides/API.md", tag: false as const, render: () => "file instructions" };
	registry.install({ name: "file", sections: [path] });
	expect(registry.snapshot().sections()[0]?.section.key).toBe(path.key);
	expect(() => registry.install({ name: "tag", sections: [{ ...path, tag: true }] })).toThrow();
	expect(() => registry.install({ name: "blank", sections: [{ ...path, key: "" }] })).toThrow();
});

it("waits for explicitly selected tools to finish restoring before resolving a saved agent", async () => {
	const provider = fauxProvider();
	const model = provider.getModel();
	const models = createModels();
	models.setProvider(provider.provider);
	const registry = createRegistry();
	const calls: string[] = [];
	const runtime = createRuntime({
		models,
		registry,
		prepareTools(names) {
			if (!names.includes("inbox") || registry.snapshot().extension("mail")) return;
			return Promise.resolve().then(() => {
				registry.install(
					defineExtension({
						name: "mail",
						tools: [
							defineTool({
								name: "inbox",
								description: "Look for messages",
								parameters: Type.Object({}),
								async execute() {
									calls.push("inbox");
									return { output: [{ type: "text", text: "Empty" }] };
								},
							}),
						],
					}),
				);
			});
		},
	});
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("inbox", {}, { id: "read" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Finished"),
	]);
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id }, activeTools: ["inbox"] },
		});
		const result = await chat.prompt("Check messages");
		expect(result.submission.status).toBe("done");
		expect(calls).toEqual(["inbox"]);
	} finally {
		await runtime.close();
	}
});
