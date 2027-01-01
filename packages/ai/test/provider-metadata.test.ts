import { expect, test, vi } from "vitest";
import { createModels, createProvider, fauxProvider, InMemoryModelsStore } from "../src/index.ts";

const auth = { apiKey: { name: "Fixture", resolve: async () => ({ auth: {} }) } };

test("discovers implemented APIs and a recommendation before a dynamic catalog has any models", async () => {
	const fixture = fauxProvider();
	const fetchModels = vi.fn(async () => {
		throw new Error("Offline");
	});
	const provider = createProvider({
		id: "empty",
		models: [],
		auth,
		recommendedModel: "preferred",
		api: { "fixture-chat": fixture.provider },
		images: { "fixture-images": { generateImages: vi.fn() } },
		classifiers: { "fixture-classifier": { classify: vi.fn() } },
		fetchModels,
	});
	const expected = {
		recommendedModel: "preferred",
		apis: { chat: ["fixture-chat"], image: ["fixture-images"], classifier: ["fixture-classifier"] },
	};
	expect(provider.getModels()).toEqual([]);
	expect(provider.getMetadata?.()).toEqual(expected);
	expect(fetchModels).not.toHaveBeenCalled();
	const models = createModels();
	models.setProvider(provider);
	expect((await models.refresh({ allowNetwork: false })).errors.size).toBe(0);
	expect(fetchModels).not.toHaveBeenCalled();
	expect((await models.refresh({ allowNetwork: true })).errors.has("empty")).toBe(true);
	expect(provider.getMetadata?.()).toEqual(expected);
});

test("shared adapters can declare chat APIs without a catalog and ignore declarations for missing map implementations", () => {
	const fixture = fauxProvider();
	const shared = createProvider({
		id: "shared",
		models: [],
		auth,
		api: fixture.provider,
		chatApis: ["first", "second"],
	});
	expect(shared.getMetadata?.()).toEqual({
		recommendedModel: null,
		apis: { chat: ["first", "second"], image: [], classifier: [] },
	});
	const mapped = createProvider<string>({
		id: "mapped",
		models: [],
		auth,
		api: { first: fixture.provider, absent: undefined },
		chatApis: ["invented"],
	});
	expect(mapped.getMetadata?.()?.apis.chat).toEqual(["first"]);
});

test("metadata is immutable and a catalog refresh cannot change the configured recommendation", async () => {
	const fixture = fauxProvider();
	const baseline = { ...fixture.getModel(), provider: "stable" };
	const provider = createProvider({
		id: "stable",
		models: [baseline],
		auth,
		api: fixture.provider,
		fetchModels: async () => [{ ...baseline, id: "new" }],
	});
	const metadata = provider.getMetadata?.();
	expect(metadata).toEqual({
		recommendedModel: baseline.id,
		apis: { chat: [baseline.api], image: [], classifier: [] },
	});
	expect(Object.isFrozen(metadata)).toBe(true);
	expect(Object.isFrozen(metadata?.apis.chat)).toBe(true);
	const models = createModels();
	models.setProvider(provider);
	expect((await models.refresh({ allowNetwork: true })).errors.size).toBe(0);
	expect(provider.getModels().map((model) => model.id)).toContain("new");
	expect(provider.getMetadata?.()).toBe(metadata);
});

test("publishes the suggested chat model with its refreshed catalog and restores both offline", async () => {
	const store = new InMemoryModelsStore();
	const fixture = fauxProvider({ provider: "team" });
	const initial = fixture.getModel();
	const option = { ...initial, id: "project" };
	let preferred: string | null = option.id;
	const open = () => {
		const provider = createProvider({
			id: "team",
			models: [initial],
			auth,
			api: fixture.provider,
			fetchModels: async () => ({ models: [option], recommendedModel: preferred }),
		});
		const models = createModels({ modelsStore: store });
		models.setProvider(provider);
		return { models, read: () => provider.getMetadata?.() };
	};
	const { models, read } = open();
	const previous = read();
	expect((await models.refresh({ allowNetwork: true })).errors.size).toBe(0);
	expect(read()?.recommendedModel).toBe(option.id);
	expect(previous?.recommendedModel).toBe(initial.id);
	expect(Object.isFrozen(read())).toBe(true);
	const offline = open();
	await offline.models.refresh({ allowNetwork: false });
	expect(offline.read()).toEqual(read());
	expect(offline.models.getModel("team", option.id)).toEqual(option);
	preferred = "missing";
	await models.refresh({ allowNetwork: true });
	expect(read()?.recommendedModel).toBe(initial.id);
	preferred = null;
	await models.refresh({ allowNetwork: true });
	expect(read()?.recommendedModel).toBeNull();
});

test("a rejected publication cannot replace the current recommendation", async () => {
	const fixture = fauxProvider({ provider: "race" });
	const initial = fixture.getModel();
	const store = new InMemoryModelsStore();
	const provider = createProvider({
		id: "race",
		models: [initial],
		auth,
		api: fixture.provider,
		fetchModels: async () => ({ models: [{ ...initial, id: "new" }], recommendedModel: "new" }),
	});
	const models = createModels({ modelsStore: store });
	models.setProvider(provider);
	vi.spyOn(store, "write").mockRejectedValueOnce(new Error("Full"));
	expect((await models.refresh({ allowNetwork: true })).errors.get("race")?.message).toBe("Full");
	expect(provider.getMetadata?.()?.recommendedModel).toBe(initial.id);
	expect(models.getModel("race", "new")).toBeUndefined();
});

test("bundled provider operations cover every shipped model without a refresh", async () => {
	const { builtinProviders } = await import("../src/providers/all.ts");
	for (const provider of builtinProviders()) {
		const metadata = provider.getMetadata?.();
		if (!metadata) throw Error(`Missing metadata for ${provider.id}`);
		if (provider.getModels().length)
			expect(provider.getModels().some((m) => m.id === metadata.recommendedModel)).toBe(true);
		else expect(metadata.recommendedModel).toBeNull();
		for (const model of provider.getAllModels?.() ?? provider.getModels()) {
			const operation = model.type === "image" || model.type === "classifier" ? model.type : "chat";
			if (!metadata.apis[operation].some((api) => api === model.api))
				throw Error(`Missing ${model.api} for ${provider.id}`);
		}
	}
});
