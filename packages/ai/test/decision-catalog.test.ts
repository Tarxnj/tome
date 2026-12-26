import { expect, it } from "vitest";
import { assembleCatalog } from "../catalog/assemble.ts";
import { buildModelsDevCatalog, parseModelsDev, type ModelsDevV2Model } from "../catalog/sources/models-dev.ts";
import { createModels } from "../src/model-registry.ts";
import { basetenProvider } from "../src/providers/baseten.ts";
import { opencodeGoProvider } from "../src/providers/opencode-go.ts";
import { opencodeProvider } from "../src/providers/opencode.ts";
import { builtinModels } from "../src/providers/all.ts";

const providers = [
	{ id: "baseten", create: basetenProvider },
	{ id: "opencode", create: opencodeProvider },
	{ id: "opencode-go", create: opencodeGoProvider },
] as const;

function entry(id: string, override: Partial<ModelsDevV2Model> = {}): ModelsDevV2Model {
	return {
		id,
		name: id,
		type: "decision",
		modalities: { input: ["text"], output: ["decision"] },
		capabilities: { tools: { supported: false }, reasoning: { supported: false } },
		limit: { context: 8192 },
		api: { systemone: { base_url: "https://decisions.invalid/v1" } },
		...override,
	};
}

function catalog(provider: string, entries: ModelsDevV2Model[]) {
	return assembleCatalog(
		buildModelsDevCatalog(
			parseModelsDev({ [provider]: { models: Object.fromEntries(entries.map((m) => [m.id, m])) } }),
		),
		{ chat: [], images: [], classifiers: [] },
		{ chat: [], classifiers: [] },
		[],
	);
}

it.each(providers)("generates $id decision metadata without treating it as chat", ({ id }) => {
	const result = catalog(id, [
		entry("priced", {
			name: "Visual decision",
			status: "deprecated",
			modalities: { input: ["text", "image/webp"], output: ["decision"] },
			limit: { context: 16384, input: 4096, output: 20 },
			cost: {
				text: {
					input: {
						price: 2,
						cache: { read: 0.5, write: { "1h": 0.75 } },
						overrides: [{ when: { context: { gt: 1000 } }, price: 3 }],
					},
					output: { price: 0 },
				},
			},
		}),
		entry("fallback", { name: "", limit: { context: 1024, input: 0 } }),
		Object.defineProperty(entry("no-limit"), "limit", { value: undefined }),
		entry("wrong-api", { api: { responses: { base_url: "https://wrong.invalid/v1" } } }),
		entry("speech", { type: "speech" }),
		entry("chat", {
			type: "chat",
			capabilities: { tools: { supported: true }, reasoning: { supported: false } },
			api: { "chat-completions": { base_url: "https://chat.invalid/v1" } },
		}),
	]);
	expect(result[id]?.filter((m) => m.type === "classifier")).toEqual([
		{
			type: "classifier",
			id: "fallback",
			name: "fallback",
			provider: id,
			api: "typesafe-system-one",
			baseUrl: "https://decisions.invalid/v1",
			input: ["text"],
			contextWindow: 1024,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			compat: { imageInput: "state-image-urls", sendImageOptInHeader: false },
		},
		{
			type: "classifier",
			id: "priced",
			name: "Visual decision",
			provider: id,
			api: "typesafe-system-one",
			baseUrl: "https://decisions.invalid/v1",
			input: ["text", "image"],
			contextWindow: 4096,
			cost: {
				input: 2,
				output: 0,
				cacheRead: 0.5,
				cacheWrite: 0.75,
				tiers: [{ inputTokensAbove: 1000, input: 3, output: 0, cacheRead: 0.5, cacheWrite: 0.75 }],
			},
			compat: { imageInput: "state-image-urls", sendImageOptInHeader: false },
		},
	]);
	expect(result[id]?.filter((m) => m.type === "chat").map((m) => m.id)).toEqual(["chat"]);
});

it("omits old fixed OpenCode classifiers when the feed lists none", () => {
	expect(catalog("opencode", []).opencode ?? []).toEqual([]);
});

it.each(["chat", "decision"])("preserves prototype-sensitive identities for %s models", (type) => {
	const result = catalog("baseten", [
		entry("__proto__", {
			type,
			capabilities: { tools: { supported: type === "chat" }, reasoning: { supported: false } },
		}),
	]);
	expect(
		result.baseten
			?.filter((model) => model.type === (type === "chat" ? "chat" : "classifier"))
			.map((model) => model.id),
	).toEqual(["__proto__"]);
});

it.each(providers)("lists bundled $id decision models through the public model collection", ({ id }) => {
	const models = builtinModels();
	const decisions = models.getModelsOfType("classifier", id);
	expect(decisions.length).toBeGreaterThan(0);
	expect(decisions.every((model) => model.provider === id && model.api === "typesafe-system-one")).toBe(true);
	for (const model of decisions) {
		expect(models.getModelOfType("classifier", id, model.id)).toEqual(model);
		expect(model.compat).toEqual({ imageInput: "state-image-urls", sendImageOptInHeader: false });
	}
});

it.each(providers)("routes generated $id classifiers through the registered provider", async ({ id, create }) => {
	const model = catalog(id, [
		entry("inspection", {
			modalities: { input: ["text", "image/png"], output: ["decision"] },
			api: { systemone: { base_url: `https://${id}.invalid/systemone/v1` } },
		}),
	])[id]?.find((m) => m.type === "classifier");
	if (model?.type !== "classifier") throw new Error("Decision model was not generated");
	const models = createModels();
	models.setProvider(create());
	const requests: unknown[] = [];
	const result = await models.classify(
		model,
		{
			state: { invoice: 17 },
			questions: {
				passed: {
					type: "bool",
					instructions: "Is the invoice valid?",
					criteria: { true: "Valid", false: "Invalid" },
				},
			},
			images: [{ type: "image", mimeType: "image/webp", data: "aW1hZ2U=" }],
		},
		{
			apiKey: "offline",
			fetch: async (url, options) => {
				requests.push({
					url: String(url),
					authorization: new Headers(options?.headers).get("authorization"),
					optIn: new Headers(options?.headers).get("typesafe-danger-zone-images"),
					body: JSON.parse(String(options?.body)),
				});
				return Response.json({ answers: { passed: { type: "noul", noul: 0.8 } } });
			},
		},
	);
	expect(result).toMatchObject({ stopReason: "stop", answers: { passed: { type: "bool", probability: 0.8 } } });
	expect(requests).toEqual([
		{
			url: `https://${id}.invalid/systemone/v1/systemone`,
			authorization: "Bearer offline",
			optIn: null,
			body: {
				model: "inspection",
				state: [{ type: "image_url", image_url: { url: "data:image/webp;base64,aW1hZ2U=" } }, { invoice: 17 }],
				questions: {
					passed: {
						type: "noul",
						instructions: "Is the invoice valid?",
						criteria: { true: "Valid", false: "Invalid" },
					},
				},
			},
		},
	]);
});
