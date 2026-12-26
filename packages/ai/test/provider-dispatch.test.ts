import { expectCapability } from "../../../test/expect-present.ts";
import { expect, test } from "vitest";
import {
	clampThinkingLevel,
	createModels,
	createProvider,
	modelsAreEqual,
	type RefreshModelsContext,
} from "../src/model-registry.ts";
import { InMemoryModelsStore } from "../src/model-store.ts";
import { fauxProvider } from "../src/providers/faux.ts";
import type { Api, ClassifierModel, ImageModel, Model, ProviderHeaders } from "../src/types.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const chat: Model<"faux" | "missing"> = {
	id: "shared",
	name: "Baseline",
	provider: "fixture",
	api: "faux",
	baseUrl: "https://fixture.invalid",
	reasoning: true,
	input: ["text"],
	contextWindow: 1000,
	maxTokens: 100,
	cost,
};
const image: ImageModel<"paint"> = {
	type: "image",
	id: "shared",
	name: "Painter",
	provider: "fixture",
	api: "paint",
	baseUrl: "https://fixture.invalid",
	input: ["text"],
	output: ["image"],
	cost,
};
const classifier: ClassifierModel<"judge"> = {
	type: "classifier",
	id: "shared",
	name: "Judge",
	provider: "fixture",
	api: "judge",
	baseUrl: "https://fixture.invalid",
	input: ["text"],
	contextWindow: 1000,
	cost,
};
const auth = { apiKey: { name: "Fixture", resolve: async () => ({ auth: { apiKey: "fixture-key" } }) } };
const deferred = { provider: "fixture", modelId: "shared", api: "faux", id: "request" };

test("catalog refresh publishes only its own cached and fetched models and replaces entries by type and ID", async () => {
	const store = new InMemoryModelsStore();
	await store.write("fixture", {
		models: [{ ...chat, name: "Cached" }, image, { ...chat, id: "foreign", provider: "another" }],
	});
	const phases: boolean[] = [];
	const scripted = fauxProvider();
	const provider = createProvider({
		id: "fixture",
		models: [chat, classifier],
		auth,
		api: scripted.provider,
		async fetchModels(context) {
			phases.push(context.allowNetwork);
			return [
				{ ...chat, name: "Fresh" },
				{ ...chat, name: "Unrelated", provider: "another" },
				{ ...image, id: "new-image" },
				{ ...classifier, provider: "another" },
			];
		},
	});
	const models = createModels({ modelsStore: store });
	models.setProvider(provider);
	expect((await models.refresh({ allowNetwork: false })).errors.size).toBe(0);
	expect(models.getAllModels("fixture").map((model) => [model.type ?? "chat", model.id, model.name])).toEqual([
		["chat", "shared", "Cached"],
		["classifier", "shared", "Judge"],
		["image", "shared", "Painter"],
	]);
	expect(phases).toEqual([]);
	expect((await models.refresh({ allowNetwork: true })).errors.size).toBe(0);
	expect(models.getAllModels("fixture").map((model) => [model.type ?? "chat", model.id, model.name])).toEqual([
		["chat", "shared", "Fresh"],
		["classifier", "shared", "Judge"],
		["image", "new-image", "Painter"],
	]);
	expect(phases).toEqual([true]);
	expect((await store.read("fixture"))?.models.map((model) => model.id)).toEqual(["shared", "new-image"]);
});

test("adapter maps resolve only registered API names, including names shared with object methods", async () => {
	const scripted = fauxProvider();
	const provider = createProvider<string>({
		id: "fixture",
		models: [chat, image, classifier],
		auth,
		api: { faux: scripted.provider },
		images: {
			paint: {
				generateImages: async () => {
					throw new Error("unexpected");
				},
			},
		},
		classifiers: {
			judge: {
				classify: async () => {
					throw new Error("unexpected");
				},
			},
		},
	});
	const context = normalizeContext({ messages: [] });
	const failed = { stopReason: "error", errorMessage: expect.stringContaining('"constructor"') };
	expect(await provider.stream({ ...chat, api: "constructor" }, context).result()).toMatchObject(failed);
	expect(await provider.generateImages?.({ ...image, api: "constructor" }, { input: [] })).toMatchObject(failed);
	expect(await provider.classify?.({ ...classifier, api: "constructor" }, { state: {}, questions: {} })).toMatchObject(
		failed,
	);
});

test("a refused cache publication prevents both adoption and network fetching", async () => {
	const scripted = fauxProvider();
	let fetched = 0;
	const provider = createProvider({
		id: "fixture",
		models: [chat],
		auth,
		api: scripted.provider,
		async fetchModels() {
			fetched++;
			return [{ ...chat, name: "Fresh" }];
		},
	});
	const publications: unknown[] = [];
	const context: RefreshModelsContext = {
		stored: { models: [{ ...chat, name: "Cached" }] },
		allowNetwork: true,
		signal: new AbortController().signal,
		async publish(value) {
			publications.push(value);
			return false;
		},
	};
	await provider.refreshModels?.(context);
	expect(fetched).toBe(0);
	expect(publications).toHaveLength(1);
	expect(provider.getModels()[0]?.name).toBe("Baseline");
});

test("cancellation during a catalog fetch leaves the previous catalog and cache unchanged", async () => {
	const controller = new AbortController(),
		scripted = fauxProvider();
	let published = 0;
	const provider = createProvider({
		id: "fixture",
		models: [chat],
		auth,
		api: scripted.provider,
		async fetchModels() {
			controller.abort();
			return [{ ...chat, name: "Fresh" }];
		},
	});
	await provider.refreshModels?.({
		allowNetwork: true,
		signal: controller.signal,
		async publish(value) {
			published++;
			value.update?.();
			return true;
		},
	});
	expect(published).toBe(0);
	expect(provider.getModels()[0]?.name).toBe("Baseline");
});

test("an unimplemented API fails through both stream entry points and optional deferred capabilities", async () => {
	const scripted = fauxProvider();
	const provider = createProvider<"faux" | "missing">({
		id: "fixture",
		models: [chat],
		auth,
		api: {
			faux: {
				stream: scripted.provider.stream,
				streamSimple: scripted.provider.streamSimple,
				fetchDeferred(model) {
					return scripted.provider.stream(model, normalizeContext({ messages: [] }));
				},
				async cancelDeferred() {},
			},
		},
	});
	const missing: Model<"missing"> = { ...chat, api: "missing" };
	for (const stream of [
		provider.stream(missing, normalizeContext({ messages: [] })),
		provider.streamSimple(missing, normalizeContext({ messages: [] })),
		expectCapability(provider, "fetchDeferred").fetchDeferred(missing, { ...deferred, api: "missing" }),
	]) {
		expect(await stream.result()).toMatchObject({
			stopReason: "error",
			errorMessage: expect.stringContaining('"missing"'),
		});
	}
	await expect(
		expectCapability(provider, "cancelDeferred").cancelDeferred(missing, { ...deferred, api: "missing" }),
	).rejects.toMatchObject({
		code: "provider",
	});
});

test("unsupported model capabilities fail without making a provider request", async () => {
	const scripted = fauxProvider(),
		models = createModels();
	models.setProvider(
		createProvider({
			id: "fixture",
			models: [chat, image, classifier],
			auth,
			api: { stream: scripted.provider.stream, streamSimple: scripted.provider.streamSimple },
		}),
	);
	expect(await models.fetchDeferred(chat, deferred)).toMatchObject({
		stopReason: "error",
		errorMessage: expect.stringContaining("does not support deferred"),
	});
	await expect(models.cancelDeferred(chat, deferred)).rejects.toMatchObject({ code: "provider" });
	expect(await models.generateImages(image, { input: [{ type: "text", text: "draw" }] })).toMatchObject({
		stopReason: "error",
		errorMessage: expect.stringContaining("does not support image generation"),
	});
	expect(await models.classify(classifier, { state: {}, questions: {} })).toMatchObject({
		stopReason: "error",
		errorMessage: expect.stringContaining("does not support classification"),
	});
});

test("model identity includes its operation type and provider rather than mutable labels", () => {
	expect(modelsAreEqual(chat, { ...chat, name: "Renamed" })).toBe(true);
	for (const candidate of [
		undefined,
		null,
		image,
		classifier,
		{ ...chat, id: "other" },
		{ ...chat, provider: "another" },
	]) {
		expect(modelsAreEqual(chat, candidate)).toBe(false);
		expect(modelsAreEqual(candidate, chat)).toBe(false);
	}
});

test("thinking selection moves to a supported level or off when the model supports none", () => {
	const sparse = {
		...chat,
		thinkingLevelMap: { off: null, minimal: null, low: null, medium: "medium", high: null, xhigh: null, max: "max" },
	};
	expect(clampThinkingLevel(sparse, "low")).toBe("medium");
	expect(clampThinkingLevel(sparse, "high")).toBe("max");
	expect(clampThinkingLevel({ ...sparse, thinkingLevelMap: { ...sparse.thinkingLevelMap, max: null } }, "max")).toBe(
		"medium",
	);
	expect(
		clampThinkingLevel(
			{
				...chat,
				thinkingLevelMap: { off: null, minimal: null, low: null, medium: null, high: null, xhigh: null, max: null },
			},
			"high",
		),
	).toBe("off");
});

test("provider defaults respect case-insensitive request overrides without mutating either source", async () => {
	const scripted = fauxProvider();
	const defaults = Object.freeze({ "X-Team": "shared", "X-Mode": "default" });
	const overrides = Object.freeze({ "x-team": "personal" });
	const seen: unknown[] = [];
	const provider = createProvider({
		id: "fixture",
		models: [chat],
		headers: defaults,
		auth,
		api: {
			stream(model, context, options) {
				seen.push(options?.headers);
				return scripted.provider.stream(model, context, options);
			},
			streamSimple: scripted.provider.streamSimple,
		},
	});
	const context = normalizeContext({ messages: [] });
	await provider.stream(chat, context, { headers: overrides }).result();
	await provider.stream(chat, context).result();
	expect(seen).toEqual([{ "x-team": "personal", "X-Mode": "default" }, defaults]);
});

test("a collection header transform can drop provider and model defaults for one request", async () => {
	const model = { ...chat, headers: { "X-Model": "configured" } };
	const scripted = fauxProvider();
	const received: ProviderHeaders[] = [];
	const models = createModels();
	const provider = createProvider<Api>({
		id: "fixture",
		models: [model],
		auth,
		headers: { "X-Team": "shared", "X-Mode": "default" },
		api: {
			stream(request, context, options) {
				received.push({ ...request.headers, ...options?.headers });
				return scripted.provider.stream(request, context, options);
			},
			streamSimple: scripted.provider.streamSimple,
		},
	});
	models.setProvider({
		...provider,
		stream: (request, context, options) => provider.stream<Api>(request, context, { ...options }),
	});
	let combined: ProviderHeaders | undefined;
	const replacement = Object.freeze({ "X-Application": "selected", "x-team": null });
	await models.complete(
		model,
		{ messages: [] },
		{
			headers: { "x-mode": "request" },
			async transformHeaders(headers) {
				combined = headers;
				return replacement;
			},
		},
	);
	await models.complete(model, { messages: [] });
	await provider.stream(model, normalizeContext({ messages: [] }), { headers: replacement }).result();
	expect(combined).toEqual({ "X-Team": "shared", "x-mode": "request", "X-Model": "configured" });
	expect(received).toEqual([
		replacement,
		{ "X-Team": "shared", "X-Mode": "default", "X-Model": "configured" },
		{ ...replacement, "X-Mode": "default", "X-Model": "configured" },
	]);
});

test("an API key lookup failure preserves its cause even without a separate check hook", async () => {
	const cause = new Error("Credential store offline");
	const models = createModels();
	models.setProvider(
		createProvider({
			id: "fixture",
			models: [chat],
			api: fauxProvider().provider,
			auth: {
				apiKey: {
					name: "Local",
					async resolve() {
						throw cause;
					},
				},
			},
		}),
	);
	await expect(models.checkAuth("fixture")).rejects.toMatchObject({
		cause,
		message: "API key auth check failed for provider fixture: Credential store offline",
	});
});
