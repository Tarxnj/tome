import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { expect, it } from "vitest";
import { createRegistry, createRuntime, defineExtension } from "../src/index.ts";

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
