import { createProvider, fauxProvider, type ClassifierModel, type ImageModel, type Provider } from "@tome/ai";
import { expect, it, onTestFinished } from "vitest";
import { definePlugin } from "../../../src/extensions/v1.js";
import { createTestHost } from "../../../src/extensions/testing.js";
import { bundleContract } from "../../../src/extensions/extension-bundle.js";

const name = "orbit";
const id = "plugin.orbit";
function pluginModel(provider = id) {
	return fauxProvider({ provider, api: "orbit-chat" }).provider;
}

it("loads multiple models from a trusted plugin without publishing its headers or implementation", async () => {
	const first = { ...pluginModel(), name: "Orbit", headers: { Authorization: "test-private-header" } };
	const second = pluginModel("plugin.orbit.alt");
	const app = await createTestHost({
		appExtensions: [definePlugin({ name, version: "1", agent: { providers: [first, second] } })],
	});
	onTestFinished(app.dispose);
	const { auth, runtime } = app.host;
	const catalogue = await auth.getCatalogue();
	expect(catalogue.connections.map((item) => item.id)).toEqual(expect.arrayContaining([first.id, second.id]));
	expect(catalogue.connections.find((item) => item.id === id)?.login).toBe("plugin");
	expect(auth.providerCatalog.find((entry) => entry.id === id)?.supportsApiKey).toBe(false);
	await expect(auth.saveApiKey(id, "unused")).rejects.toThrow(/plugin sign-in/);
	expect(() => auth.startApiKeyLogin(id)).toThrow(/interactive API key/);
	expect(JSON.stringify([catalogue, auth.providerCatalog])).not.toContain("test-private-header");
	expect(await auth.resolveModelRef({ provider: id })).toMatchObject({ provider: id, modelId: "faux-1" });
	await expect(
		auth.saveCustomEndpoint({ id, name, baseUrl: "http://localhost:5000", defaultModel: "other", models: ["other"] }),
	).rejects.toThrow(/reserved/);
	await auth.setDefaultProvider(id);
	await expect(
		runtime.changeModules([{ name, providers: [second] }], [], () => {
			throw new Error("Failed to persist");
		}),
	).rejects.toThrow("Failed to persist");
	expect(auth.models.getProvider(id)).toBe(first);
	runtime.reloadExtensions([{ name, providers: [second] }]);
	expect(await auth.resolveModelRef()).toBeNull();
	expect((await auth.getCatalogue()).defaultProvider).toBe(id);
	await auth.removeConnection(id);
	expect((await auth.getCatalogue()).connections.some((item) => item.id === id)).toBe(false);
});

it("rejects a broken or conflicting declaration before changing the active provider", async () => {
	const provider = pluginModel();
	const app = await createTestHost({ extensions: [{ name, providers: [provider] }] });
	onTestFinished(app.dispose);
	const { runtime, auth } = app.host;
	const model = provider.getModels()[0];
	if (!model) throw new Error("Expected a test model");
	const invalid: Provider[][] = [
		[pluginModel("openai")],
		[pluginModel("plugin.orbital")],
		[pluginModel("plugin.orbit.")],
		[provider, provider],
		[{ ...provider, auth: {} }],
		[{ ...provider, name: " " }],
		[{ ...provider, getAllModels: () => [{ ...model, provider: "other" }] }],
		[{ ...provider, getAllModels: () => [model, model] }],
		[{ ...provider, getModels: () => [] }],
		[{ ...provider, getModels: () => [{ ...model, id: "unknown" }] }],
		[{ ...provider, getModels: () => [{ ...model, api: "alternate-chat" }] }],
		[{ ...provider, getModels: () => [{ ...model, input: ["text", "image", "text"] }] }],
	];
	for (const providers of invalid) {
		expect(() => runtime.reloadExtensions([{ name, providers }])).toThrow(/provider|model/i);
		expect(auth.models.getProvider(id)).toBe(provider);
	}
	expect(() => runtime.reloadExtensions([{ name: "unscoped.name", providers: [provider] }])).toThrow(/plugin name/);
	expect(bundleContract([{ name, providers: [provider] }])).not.toBe(
		bundleContract([{ name, providers: [{ ...provider, name: "Another" }] }]),
	);
	expect(bundleContract([{ name, providers: [provider] }])).toBe(
		bundleContract([{ name, providers: [{ ...provider, headers: { Authorization: "private" } }] }]),
	);
});

it("cancels a sign-in when its provider leaves, keeping unrelated plugin changes harmless", async () => {
	const account: Provider = {
		...pluginModel(),
		auth: {
			oauth: {
				name: "Orbit",
				async login(interaction) {
					await interaction.prompt({ type: "secret", message: "Passcode" });
					throw new Error("Unexpected passcode");
				},
				refresh: async (credential) => credential,
				toAuth: async () => ({}),
			},
		},
	};
	const extension = { name, providers: [account] };
	const app = await createTestHost({ extensions: [extension] });
	onTestFinished(app.dispose);
	const { auth, runtime } = app.host;
	expect(auth.providerCatalog.find((entry) => entry.id === id)).toMatchObject({
		supportsOAuth: true,
		supportsApiKey: false,
	});
	const flow = auth.startOAuth(id);
	await expect.poll(() => auth.getOAuthSession(flow.id)?.status).toBe("waiting_code");
	runtime.reloadExtensions([extension, { name: "extra" }]);
	expect(auth.getOAuthSession(flow.id)?.status).toBe("waiting_code");
	runtime.reloadExtensions([]);
	expect(auth.getOAuthSession(flow.id)?.status).toBe("cancelled");
	expect(auth.providerCatalog.some((entry) => entry.id === id)).toBe(false);
});

it("keeps settings usable when a provider returns malformed model labels after installation", async () => {
	const provider = pluginModel();
	const app = await createTestHost({ extensions: [{ name, providers: [provider] }] });
	onTestFinished(app.dispose);
	const model = provider.getModels()[0];
	if (!model) throw new Error("Missing test model");
	Reflect.set(model, "name", 123);
	expect(() => app.host.runtime.reloadExtensions([{ name, providers: [provider] }])).toThrow(/model/i);
	const result = await app.host.auth.getCatalogue();
	expect(result.connections.find((entry) => entry.id === id)).toMatchObject({ ready: false, models: [] });
	expect(await app.host.auth.resolveModelRef({ provider: id })).toBeNull();
});

it("keeps the other accounts usable if a plugin catalog becomes unreadable", async () => {
	const provider = pluginModel();
	const other = pluginModel("plugin.orbit.other");
	const app = await createTestHost({ extensions: [{ name, providers: [provider, other] }] });
	onTestFinished(app.dispose);
	const { auth } = app.host;
	await auth.setDefaultProvider(id);
	provider.getModels = () => {
		throw new Error("Private service failure");
	};
	const catalogue = await auth.getCatalogue();
	expect(catalogue.connections.find((entry) => entry.id === id)).toMatchObject({ ready: false, models: [] });
	expect(JSON.stringify(catalogue)).not.toContain("Private service failure");
	expect(await auth.resolveModelRef()).toBeNull();
	expect(await auth.resolveModelRef({ provider: other.id })).toMatchObject({ provider: other.id });
	provider.getMetadata = () => {
		throw new Error("Private recommendation failure");
	};
	expect(auth.providerCatalog.find((entry) => entry.id === id)?.defaultModel).toBe("");
	expect(auth.providerCatalog.find((entry) => entry.id === other.id)).toBeDefined();
});

it.each([
	["xai", "grok-4.7"],
	["moonshotai", "kimi-k3.1-pro"],
])("selects the recommended chat model on first connection to %s", async (provider, modelId) => {
	const app = await createTestHost();
	onTestFinished(app.dispose);
	const { auth } = app.host;
	const catalog = await auth.saveApiKey(provider, "fixture");
	expect(catalog.connections.find((item) => item.id === provider)?.defaultModel).toBe(modelId);
	expect(catalog).toMatchObject({ defaultProvider: provider, defaultModel: modelId });
	expect(await auth.resolveModelRef({ provider })).toMatchObject({ provider, modelId });
});

it("uses a provider recommendation only when the account can access that model", async () => {
	const provider = pluginModel();
	const first = provider.getModels()[0];
	const metadata = provider.getMetadata?.();
	if (!first || !metadata) throw new Error("Missing fixture metadata");
	const preferred = { ...first, id: "preferred" };
	const getModels = () => [first, preferred];
	let available = true;
	const account: Provider = {
		...provider,
		getModels,
		getAllModels: getModels,
		getMetadata: () => ({ ...metadata, recommendedModel: preferred.id }),
		filterModels: (models) => (available ? models : [first]),
	};
	const app = await createTestHost({ extensions: [{ name, providers: [account] }] });
	onTestFinished(app.dispose);
	const { auth } = app.host;
	expect(await auth.resolveModelRef({ provider: id })).toMatchObject({ provider: id, modelId: preferred.id });
	available = false;
	expect(await auth.resolveModelRef({ provider: id })).toMatchObject({ provider: id, modelId: first.id });
	expect(await auth.resolveModelRef({ provider: id, modelId: preferred.id })).toBeNull();
	account.getMetadata = () => {
		throw new Error("Temporary recommendation failure");
	};
	expect(await auth.resolveModelRef({ provider: id, modelId: first.id })).toMatchObject({ modelId: first.id });
	expect(await auth.resolveModelRef({ provider: id })).toMatchObject({ modelId: first.id });
});

it("checks a refreshed recommendation against the current account without replacing an explicit choice", async () => {
	const fixture = fauxProvider({ provider: id });
	const original = fixture.getModel();
	const next = { ...original, id: "another", name: "Another" };
	let allowed = true;
	const provider = createProvider({
		id,
		auth: fixture.provider.auth,
		api: fixture.provider,
		models: [original],
		fetchModels: async () => ({ models: [next], recommendedModel: next.id }),
		filterModels: (catalog) => (allowed ? catalog : [original]),
	});
	const app = await createTestHost({ extensions: [{ name, providers: [provider] }] });
	onTestFinished(app.dispose);
	const { auth } = app.host;
	expect(await auth.resolveModelRef({ provider: id })).toMatchObject({ modelId: original.id });
	expect((await auth.models.refresh({ providers: [id], allowNetwork: true })).errors.size).toBe(0);
	expect(await auth.resolveModelRef({ provider: id })).toMatchObject({ modelId: next.id });
	expect(await auth.resolveModelRef({ provider: id, modelId: original.id })).toMatchObject({ modelId: original.id });
	allowed = false;
	expect(await auth.resolveModelRef({ provider: id })).toMatchObject({ modelId: original.id });
});

it("only offers cache controls for models the connected account can access", async () => {
	const provider = pluginModel();
	const ordinary = provider.getModels()[0];
	if (!ordinary) throw new Error("Missing fixture model");
	const getModels = () => [ordinary, { ...ordinary, id: "other-plan", promptCache: { short: 300, long: 3600 } }];
	const account: Provider = { ...provider, getModels, getAllModels: getModels, filterModels: () => [ordinary] };
	const app = await createTestHost({ extensions: [{ name, providers: [account] }] });
	onTestFinished(app.dispose);
	const { auth } = app.host;
	const connection = (await auth.getCatalogue()).connections.find((entry) => entry.id === id);
	expect(connection?.ready).toBe(true);
	expect(connection?.models).toHaveLength(1);
	expect(connection?.promptCache).toBeUndefined();
	await expect(auth.setPromptCache(id, { retention: "long", warm: false })).rejects.toMatchObject({ status: 409 });
});

it("includes model recommendations and prompt lifetimes when matching a worker to its host", () => {
	const provider = pluginModel();
	const contract = (item: Provider) => bundleContract([{ name, providers: [item] }]);
	const model = provider.getModels()[0];
	const metadata = provider.getMetadata?.();
	if (!model || !metadata) throw new Error("Missing fixture metadata");
	const withLifetime = (short: number): Provider => {
		const getModels = () => [{ ...model, promptCache: { short } }];
		return { ...provider, getModels, getAllModels: getModels };
	};
	expect(contract({ ...provider, getMetadata: () => ({ ...metadata, recommendedModel: "another" }) })).not.toBe(
		contract(provider),
	);
	expect(contract(withLifetime(60))).not.toBe(contract(withLifetime(300)));
	expect(() => contract(withLifetime(-1))).toThrow(/cache/i);
});

it("catches inconsistent or unusable prices before a worker can misreport spend", () => {
	const provider = pluginModel();
	const model = provider.getModels()[0];
	if (!model) throw new Error("Expected a model");
	const rates = { input: 2, output: 4, cacheRead: 1, cacheWrite: 3 };
	const priced = (cost: typeof model.cost): Provider => {
		const getModels = () => [{ ...model, cost }];
		return { ...provider, getModels, getAllModels: getModels };
	};
	const contract = (entry: Provider) => bundleContract([{ name, providers: [entry] }]);
	const baseline = contract(priced(rates));
	expect(contract(priced({ ...rates, input: 3 }))).not.toBe(baseline);
	expect(contract(priced({ ...rates, imageOutput: 5 }))).not.toBe(baseline);
	const tiers = [{ ...rates, inputTokensAbove: 1000, output: 12 }];
	expect(contract(priced({ ...rates, tiers }))).not.toBe(baseline);
	expect(() => contract({ ...provider, getModels: priced(rates).getModels })).toThrow(/inconsistent/i);
	for (const invalid of [
		{ ...rates, output: -1 },
		{ ...rates, cacheWrite: NaN },
		{ ...rates, imageOutput: Infinity },
		{ ...rates, tiers: [{ ...rates, inputTokensAbove: -20 }] },
		{ ...rates, tiers: [{ ...rates, inputTokensAbove: 10, cacheRead: -1 }] },
	])
		expect(() => contract(priced(invalid))).toThrow(/price|cost/i);
});

it("rejects unusable specialist models without dropping the active classifier", async () => {
	const model = fauxProvider({ provider: id }).getModel();
	const judge: ClassifierModel<"test"> = { ...model, api: "test", type: "classifier", contextWindow: 4096 };
	const paint: ImageModel<"test"> = { ...model, api: "test", type: "image", output: ["image"] };
	const classifier: Provider = {
		...pluginModel(),
		getModels: () => [],
		getAllModels: () => [judge],
		async classify() {
			throw new Error("No classification requested");
		},
	};
	const app = await createTestHost({ extensions: [{ name, providers: [classifier] }] });
	onTestFinished(app.dispose);
	const { auth, runtime } = app.host;
	expect(auth.models.getProvider(id)).toBe(classifier);
	const invalid: Provider[] = [
		{ ...classifier, getAllModels: () => [{ ...judge, contextWindow: -1 }] },
		{ ...classifier, getAllModels: () => [{ ...judge, contextWindow: NaN }] },
		{ ...pluginModel(), getModels: () => [], getAllModels: () => [judge] },
		{ ...classifier, getAllModels: () => [paint] },
		{
			...classifier,
			getAllModels: () => [{ ...paint, output: ["text"] } satisfies ImageModel<"test">],
			async generateImages() {
				throw new Error("No images requested");
			},
		},
	];
	for (const provider of invalid) {
		expect(() => runtime.reloadExtensions([{ name, providers: [provider] }])).toThrow(/model capabilities/i);
		expect(auth.models.getProvider(id)).toBe(classifier);
	}
});
