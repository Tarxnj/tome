import { buildCustomProvider, discoverModels, endpointModels, endpointUrl } from "./endpoint.js";
import { ProviderCache } from "./prompt-cache.js";
import { HttpError } from "@tome/kit/http";
import {
	type Api,
	type Credential,
	type CredentialStore,
	getSupportedThinkingLevels,
	type Model,
	type MutableModels,
	type Provider,
} from "@tome/ai";
import { builtinModels } from "@tome/ai/providers/all";
import { anthropicProvider } from "@tome/ai/providers/anthropic";
import {
	type CatalogueConnection,
	type PromptCachePreference,
	type ModelCatalogue,
	type ModelOption,
	type OAuthSessionState,
	providerCatalogEntry,
	PROVIDER_CATALOG,
	endpointDefaults,
	type EndpointApi,
	type EndpointModels,
	type EndpointEdit,
	type ThinkingLevel,
	type ModelDefaults,
} from "@tome/shared";

import type { TomeDb } from "../../../src/storage/database.js";
import type { CustomProviderRecord } from "./custom-provider-store.js";
import type { SecretBox } from "../../../src/security.js";

import type { AgentExtension } from "../../../src/extensions/agent-extension.js";
import { isPluginProvider, providerContract, providerEntry, providerRecommendation } from "./plugin-providers.js";
import { supportsSpecialist } from "./specialists.js";
import { ProviderSignIns } from "./sign-ins.js";
import { AccountModels } from "./account-models.js";
import { modelSelection } from "../model-selection.js";

function vendorForModel(providerId: string, modelId: string): string {
	const id = modelId.toLowerCase();
	if (id.includes("claude") || providerId === "anthropic") return "anthropic";
	if (
		id.includes("gpt") ||
		id.includes("codex") ||
		id.startsWith("o1") ||
		id.startsWith("o3") ||
		id.startsWith("o4") ||
		providerId.startsWith("openai")
	) {
		return "openai";
	}
	if (id.includes("gemini") || providerId.startsWith("google")) return "google";
	if (id.includes("grok") || providerId === "xai") return "xai";
	return providerId;
}

function mapRuntimeModel(model: Model<Api>): ModelOption {
	const reasoning = Boolean(model.reasoning);
	const efforts = reasoning ? getSupportedThinkingLevels(model) : [];
	return {
		id: model.id,
		label: model.name?.trim().replace(/\s+/g, " ") || model.id,
		...(model.label ? { note: model.label } : {}),
		provider: model.provider,
		vendor: vendorForModel(model.provider, model.id),
		reasoning,
		efforts,
		defaultEffort: efforts.includes("medium") ? "medium" : (efforts[0] ?? null),
		contextWindow: model.contextWindow || 128_000,
		vision: Array.isArray(model.input) && model.input.includes("image"),
	};
}

function chatOptions(models: readonly Model<Api>[], endpoint?: CustomProviderRecord) {
	const options = [...models].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map(mapRuntimeModel);
	if (endpoint) {
		const definitions = new Map(
			endpoint.models
				.map((entry) => (typeof entry === "string" ? endpointDefaults(entry) : entry))
				.map((model) => [model.id, model]),
		);
		for (const option of options) {
			const { api, name, maxTokens, cost } = definitions.get(option.id) ?? endpointDefaults(option.id);
			option.endpoint = { api, maxTokens, cost, ...(name && { name }) };
		}
	}
	const ids = new Set(options.map((model) => model.id));
	for (const [name, matches] of Map.groupBy(options, (model) => model.label)) {
		if (matches.length < 2 && !ids.has(name)) continue;
		for (const model of matches) {
			if (model.id === name) continue;
			model.note = model.note ? `${name} · ${model.note}` : name;
			model.label = model.id;
		}
	}
	return options;
}

function defaultModelId(models: ModelOption[], provider: Provider | undefined, preferred?: string): string | null {
	if (preferred && models.some((model) => model.id === preferred)) return preferred;
	const recommendation = providerRecommendation(provider);
	return models.find((model) => model.id === recommendation)?.id ?? models[0]?.id ?? null;
}

/** Manages provider accounts and credentials for the workspace. */
export class AuthManager {
	readonly models: MutableModels;
	readonly cache: ProviderCache;
	readonly #db: TomeDb;
	readonly #credentials: CredentialStore;
	readonly #secrets: SecretBox;
	readonly #signIns: ProviderSignIns;
	readonly #accountModels: AccountModels;
	readonly #renewals = new Map<string, Promise<boolean>>();
	readonly #builtinProviderIds = new Set<string>();
	readonly #onEndpointChanged: (() => void) | undefined;

	constructor(options: {
		db: TomeDb;
		credentials: CredentialStore;
		secrets: SecretBox;
		onOAuthUpdate?: (session: OAuthSessionState) => void;
		onEndpointChanged?: () => void;
		onIdleUntil?: (deadline: number) => void;
		allowIdleCache?: boolean;
	}) {
		this.#db = options.db;
		this.#credentials = options.credentials;
		this.#secrets = options.secrets;
		this.#signIns = new ProviderSignIns(options.onOAuthUpdate);
		this.#onEndpointChanged = options.onEndpointChanged;
		this.models = builtinModels({ credentials: this.#credentials });
		this.cache = new ProviderCache(this.#db.sqlite, this.models, options.onIdleUntil, options.allowIdleCache);
		this.#accountModels = new AccountModels(this.#db.sqlite, this.#secrets, this.models, this.#credentials);
		this.models.setProvider(anthropicProvider({ claudeCodeToolNames: false }));
		for (const p of this.models.getProviders()) {
			this.#builtinProviderIds.add(p.id);
		}
	}

	get providerCatalog() {
		return [...PROVIDER_CATALOG, ...this.#plugins().map(providerEntry)];
	}

	#plugins() {
		return this.models.getProviders().filter(({ id }) => isPluginProvider(id));
	}

	/** Validate without publishing. Only the successful registry commit may swap accounts. */
	prepareProviders(extensions: readonly AgentExtension[]) {
		const next = new Map<string, Provider>();
		for (const extension of extensions) {
			providerContract(extension);
			for (const provider of extension.providers ?? []) next.set(provider.id, provider);
		}
		const changed = this.#plugins().filter((current) => next.get(current.id) !== current);
		for (const { id } of changed) this.#signIns.ensureEditable(id);
		return () => {
			if (changed.length) this.cache.cancel();
			for (const current of changed) {
				this.cancelOAuthForProvider(current.id);
				if (!next.has(current.id)) this.models.deleteProvider(current.id);
			}
			for (const [id, provider] of next)
				if (this.models.getProvider(id) !== provider) this.models.setProvider(provider);
		};
	}

	async #endpoints() {
		const endpoints = new Map<string, CustomProviderRecord>();
		for (const record of await this.#db.customProviders.list()) {
			if (!this.#builtinProviderIds.has(record.id) && !isPluginProvider(record.id)) endpoints.set(record.id, record);
		}
		return endpoints;
	}

	async init(): Promise<void> {
		await this.cache.load();
		await this.#accountModels.load();
		const custom = await this.#endpoints();
		for (const { id } of this.models.getProviders()) {
			if (!this.#builtinProviderIds.has(id) && !custom.has(id) && !isPluginProvider(id))
				this.models.deleteProvider(id);
		}
		for (const record of custom.values()) {
			try {
				this.models.setProvider(buildCustomProvider(record, this.#secrets));
			} catch {
				this.models.deleteProvider(record.id);
				process.emitWarning(`Could not load custom endpoint ${record.id}. Check its saved settings and key.`);
			}
		}
	}

	#renewSignIn(provider: string): Promise<boolean> {
		const existing = this.#renewals.get(provider);
		if (existing) return existing;
		const renewal = this.models
			.getAuth(provider, { minOAuthValidityMs: 0 })
			.then((auth) => Boolean(auth))
			.finally(() => this.#renewals.delete(provider));
		this.#renewals.set(provider, renewal);
		return renewal;
	}

	async #signInError(provider: string): Promise<string | undefined> {
		let credential: Credential | undefined;
		try {
			credential = await this.#credentials.read(provider);
		} catch {
			return "Could not read the saved sign-in. Check the workspace key or remove the account and reconnect.";
		}
		if (credential?.type !== "oauth") return "Reconnect to restore this sign-in.";
		if (credential.expires > Date.now()) return undefined;
		try {
			return (await this.#renewSignIn(provider)) ? undefined : "Reconnect to restore this sign-in.";
		} catch {
			return "The sign-in expired and renewal failed. Retry or reconnect.";
		}
	}

	async getCatalogue(): Promise<ModelCatalogue> {
		return this.#catalogue(await this.#db.getSettings());
	}

	async #catalogue(settings: ModelDefaults, only?: string | null): Promise<ModelCatalogue> {
		const [storedCreds, customMap, cacheUsage] = await Promise.all([
			this.#credentials.list(),
			this.#endpoints(),
			this.cache.usage(),
		]);
		const credMap = new Map(storedCreds.map((c) => [c.providerId, c.type]));

		const providers = this.models.getProviders().filter(({ id }) => !only || id === only);
		const signIns = new Map(
			providers.filter(({ id }) => credMap.get(id) === "oauth").map(({ id }) => [id, this.#signInError(id)]),
		);
		const connections: CatalogueConnection[] = [];
		for (const provider of providers) {
			const customRecord = customMap.get(provider.id);
			const storedType = credMap.get(provider.id);
			let connectionError = await signIns.get(provider.id);
			let models: ModelOption[] = [];
			let promptCache: CatalogueConnection["promptCache"];
			const specialists = { image: 0, classifier: 0 };
			let toolsOnly = false;
			if (!connectionError) {
				try {
					const available = await this.models.getAllAvailable(provider.id);
					const chat: Model<Api>[] = [];
					for (const model of available) {
						if (model.type === "image" || model.type === "classifier") {
							if (supportsSpecialist(provider, model)) specialists[model.type]++;
						} else chat.push(model);
					}
					promptCache = this.cache.describe(provider, new Set(chat.map((m) => m.id)), cacheUsage.get(provider.id));
					// Losing access to a selected chat account must not silently switch providers.
					toolsOnly = specialists.image + specialists.classifier > 0 && !provider.getModels().length;
					models = chatOptions(chat, customRecord);
				} catch {
					// One broken catalog cannot block the other providers or the Settings screen.
					connectionError = "Could not check model access. Reconnect this account.";
				}
			}
			const hasSpecialists = !connectionError && specialists.image + specialists.classifier > 0;
			if (!models.length && !toolsOnly) {
				if (
					!connectionError &&
					!customRecord &&
					!storedType &&
					!hasSpecialists &&
					!(isPluginProvider(provider.id) && settings.defaultProvider === provider.id)
				)
					continue;
				connectionError ??= "No chat models are available. Check model access or reconnect this account.";
			}
			const catalogMeta = providerCatalogEntry(provider.id);
			const login: CatalogueConnection["login"] = customRecord
				? "endpoint"
				: storedType === "oauth"
					? "oauth"
					: storedType === "api_key"
						? "api-key"
						: isPluginProvider(provider.id)
							? "plugin"
							: "env";

			connections.push({
				...(promptCache && { promptCache }),
				...(this.#accountModels.uses(provider.id) && { accountModels: true }),
				id: provider.id,
				provider: provider.id,
				label: customRecord?.name ?? catalogMeta?.name ?? provider.name,
				mark: catalogMeta?.mark ?? null,
				login,
				ready: !connectionError,
				...(connectionError ? { error: connectionError } : {}),
				isDefault: settings.defaultProvider === provider.id && !toolsOnly,
				...(hasSpecialists && { specialists }),
				defaultModel: defaultModelId(models, provider, customRecord?.defaultModel ?? catalogMeta?.defaultModel),
				...(customRecord ? { baseUrl: customRecord.baseUrl, endpointVersion: customRecord.updatedAt } : {}),
				models,
			});
		}

		// Disabled providers keep their saved login and default until the owner disconnects or re-enables them.
		const retained = new Set(credMap.keys());
		if (settings.defaultProvider) retained.add(settings.defaultProvider);
		for (const id of retained) {
			if (!isPluginProvider(id) || (only && id !== only) || this.models.getProvider(id)) continue;
			const type = credMap.get(id);
			connections.push({
				id,
				provider: id,
				label: id,
				mark: null,
				login: type === "api_key" ? "api-key" : (type ?? "plugin"),
				ready: false,
				error: "Plugin unavailable. Enable the provider plugin or disconnect this account.",
				isDefault: settings.defaultProvider === id,
				defaultModel: "",
				models: [],
			});
		}

		const selected =
			connections.find((connection) => connection.isDefault) ??
			connections.find((connection) => connection.ready && connection.models.length > 0) ??
			connections.find((connection) => !connection.ready);
		const defaultModel =
			selected?.isDefault && selected.models.some((model) => model.id === settings.defaultModel)
				? settings.defaultModel
				: (selected?.defaultModel ?? null);
		if (selected) selected.isDefault = true;
		return {
			connections,
			defaultProvider: selected?.id ?? null,
			defaultModel,
			defaultThinking: settings.defaultThinking,
			needsSetup: !connections.some((connection) => connection.ready && connection.models.length > 0),
		};
	}

	async resolveModelRef(overrides?: {
		provider?: string | null;
		modelId?: string | null;
		thinkingLevel?: ThinkingLevel | null;
	}): Promise<{ provider: string; modelId: string; thinkingLevel: ThinkingLevel } | null> {
		// Sending to one provider must not renew unrelated accounts or wait on their network requests.
		const settings = await this.#db.getSettings();
		const catalogue = await this.#catalogue(settings, overrides?.provider || settings.defaultProvider);
		const { connection, model } = modelSelection(catalogue, overrides?.provider, overrides?.modelId);
		if (!connection || !model) return null;
		const requested = overrides?.thinkingLevel ?? catalogue.defaultThinking;
		const effort = requested && model.efforts.includes(requested) ? requested : (model.defaultEffort ?? "off");
		return {
			provider: connection.id,
			modelId: model.id,
			thinkingLevel: effort,
		};
	}

	async #recordConnection(providerId: string, providerName: string, method: "api_key" | "oauth") {
		await this.#resetConnection(providerId);
		const oauth = method === "oauth";
		const settings = await this.#db.getSettings();
		const catalogMeta = providerCatalogEntry(providerId);
		if (!settings.defaultProvider) {
			const models = await this.models.getAvailable(providerId);
			if (models.length)
				await this.#db.updateSettings({
					defaultProvider: providerId,
					defaultModel: defaultModelId(
						chatOptions(models),
						this.models.getProvider(providerId),
						catalogMeta?.defaultModel,
					),
					onboardingCompleted: true,
				});
		}
		const name = catalogMeta?.name ?? providerName;
		await this.#db.recordAudit({
			agentId: null,
			agentName: null,
			channelId: null,
			startedBy: "user",
			action: oauth ? `Signed in to ${name} via OAuth` : `Connected ${name} with API key`,
			toolName: null,
			subject: providerId,
			outcome: "allowed",
			decision: oauth ? "Saved encrypted OAuth tokens" : "Saved encrypted credential",
		});
	}

	async saveApiKey(providerId: string, apiKey: string): Promise<ModelCatalogue> {
		const trimmed = apiKey.trim();
		if (!trimmed) throw new HttpError(400, "API key cannot be empty.");
		const provider = this.models.getProvider(providerId);
		if (!provider) throw new HttpError(400, `Unknown provider "${providerId}".`);
		if (!this.#builtinProviderIds.has(providerId) && (await this.#endpoints()).has(providerId))
			throw new HttpError(400, "Save the key with the custom endpoint and its server address.");
		if (isPluginProvider(providerId))
			throw new HttpError(400, "Use the plugin sign-in in AI Providers to connect this account.");
		if (!provider.auth.apiKey)
			throw new HttpError(400, `Provider "${provider.name}" uses OAuth sign-in instead of an API key.`);

		this.#signIns.ensureEditable(providerId);
		this.cancelOAuthForProvider(providerId);
		await this.#credentials.modify(providerId, async () => ({
			type: "api_key",
			key: trimmed,
		}));

		await this.#recordConnection(providerId, provider.name, "api_key");
		return this.getCatalogue();
	}

	async saveCustomEndpoint(input: {
		id: string;
		name: string;
		baseUrl: string;
		apiKey?: string;
		defaultModel: string;
		models?: EndpointModels;
		api?: EndpointApi;
	}): Promise<ModelCatalogue> {
		if (isPluginProvider(input.id)) throw new HttpError(400, "This ID is reserved for plugin providers.");
		if (this.#builtinProviderIds.has(input.id)) {
			throw new HttpError(
				400,
				`Provider ID "${input.id}" is reserved for a built-in provider. Choose a different endpoint name.`,
			);
		}
		const baseUrl = endpointUrl(input.baseUrl);
		if (!baseUrl)
			throw new HttpError(
				400,
				"Base URL must use HTTP or HTTPS without embedded credentials, a query or a fragment.",
			);
		const discovered = input.models?.length ? input.models : await discoverModels(baseUrl, input.apiKey, input.api);
		const { models, defaultModel } = endpointModels(discovered, input.defaultModel, input.api);
		const record = await this.#db.customProviders.upsert({
			id: input.id,
			name: input.name.trim() || input.id,
			baseUrl,
			apiKeyEnc: input.apiKey?.trim() ? this.#secrets.encrypt(input.apiKey.trim()) : null,
			defaultModel,
			models,
		});
		this.models.setProvider(buildCustomProvider(record, this.#secrets));
		this.#onEndpointChanged?.();

		const settings = await this.#db.getSettings();
		if (!settings.defaultProvider) {
			await this.#db.updateSettings({
				defaultProvider: record.id,
				defaultModel: record.defaultModel,
				onboardingCompleted: true,
			});
		}
		await this.#db.recordAudit({
			agentId: null,
			agentName: null,
			channelId: null,
			startedBy: "user",
			action: `Connected endpoint ${record.name}`,
			toolName: null,
			subject: record.baseUrl,
			outcome: "allowed",
			decision: `Loaded ${models.length} model(s)`,
		});
		return this.getCatalogue();
	}

	readonly discoverEndpointModels = discoverModels;

	async saveEndpointModel({ id, version, model }: EndpointEdit) {
		const record = (await this.#endpoints()).get(id);
		if (!record) throw new HttpError(404, "This endpoint is no longer available.");
		const others = record.models.filter((item) => (typeof item === "string" ? item : item.id) !== model.id);
		const { models } = endpointModels([...others, model], record.defaultModel);
		const provider = buildCustomProvider({ ...record, models }, this.#secrets);
		if (version !== record.updatedAt || !(await this.#db.customProviders.updateModels(id, version, models)))
			throw new HttpError(409, "This connection has changed. Close the editor and reopen it before saving.");
		this.models.setProvider(provider);
		this.#onEndpointChanged?.();
		return this.getCatalogue();
	}

	async setPromptCache(provider: string, preference: PromptCachePreference) {
		const catalogue = await this.#catalogue(await this.#db.getSettings(), provider);
		const connection = catalogue.connections.find((c) => c.id === provider);
		if (!connection?.ready) throw new HttpError(409, "Connect this provider before changing its prompt cache.");
		await this.cache.save(provider, preference, connection.promptCache);
		this.#onEndpointChanged?.();
		return this.getCatalogue();
	}

	async #resetConnection(providerId: string) {
		await this.cache.reset(providerId);
		if (providerId === "openrouter") this.#accountModels.clear();
		this.#onEndpointChanged?.();
	}

	async setAccountModels(enabled: boolean) {
		await this.#accountModels.change(enabled);
		this.#onEndpointChanged?.();
		return this.getCatalogue();
	}

	async removeConnection(providerId: string): Promise<ModelCatalogue> {
		this.#signIns.ensureEditable(providerId);
		this.cancelOAuthForProvider(providerId);
		await this.#credentials.delete(providerId);
		await this.#resetConnection(providerId);
		const deletedCustom = await this.#db.customProviders.delete(providerId);
		if (deletedCustom && !this.#builtinProviderIds.has(providerId)) {
			this.models.deleteProvider(providerId);
			this.#onEndpointChanged?.();
		}
		const settings = await this.#db.getSettings();
		if (settings.defaultProvider === providerId) {
			await this.#db.updateSettings({ defaultProvider: null, defaultModel: null });
		}
		await this.#db.recordAudit({
			agentId: null,
			agentName: null,
			channelId: null,
			startedBy: "user",
			action: `Disconnected AI provider ${providerId}`,
			toolName: null,
			subject: providerId,
			outcome: "allowed",
			decision: "Removed saved credential",
		});
		return this.getCatalogue();
	}

	async setDefaultProvider(
		providerId: string,
		modelId?: string | null,
		thinking?: ThinkingLevel,
	): Promise<ModelCatalogue> {
		const catalogue = await this.getCatalogue();
		const conn = catalogue.connections.find((c) => c.id === providerId);
		if (!conn) throw new HttpError(400, `Provider "${providerId}" is not connected.`);
		if (!conn.ready) throw new HttpError(400, conn.error ?? "Reconnect the provider in AI Providers.");
		if (!conn.models.length) throw new HttpError(400, "Choose a provider with a chat model.");
		if (modelId && !conn.models.some((model) => model.id === modelId))
			throw new HttpError(400, "The selected model is unavailable. Choose another model in AI Providers.");
		await this.#db.updateSettings({
			defaultProvider: conn.id,
			defaultModel: modelId || conn.defaultModel,
			...(thinking ? { defaultThinking: thinking } : {}),
		});
		return this.getCatalogue();
	}

	startOAuth(providerId: string): OAuthSessionState {
		const provider = this.models.getProvider(providerId);
		if (!provider?.auth.oauth)
			throw new HttpError(400, `Provider "${providerId}" does not support browser OAuth sign-in.`);
		return this.#login(provider, "oauth");
	}

	startApiKeyLogin(providerId: string): OAuthSessionState {
		const provider = this.models.getProvider(providerId);
		if (!isPluginProvider(providerId) || !provider?.auth.apiKey?.login)
			throw new HttpError(400, "This provider does not offer interactive API key setup.");
		return this.#login(provider, "api_key");
	}

	#login(provider: Provider, method: "oauth" | "api_key") {
		return this.#signIns.start(provider.id, async (interaction) => {
			await this.models.login(provider.id, method, interaction, { agentName: "tome" });
			interaction.signal?.throwIfAborted();
			await this.#recordConnection(provider.id, provider.name, method);
		});
	}

	submitOAuthCode(sessionId: string, code: string, promptId: string | null) {
		return this.#signIns.submitOAuthCode(sessionId, code, promptId);
	}
	getOAuthSession(sessionId: string) {
		return this.#signIns.getOAuthSession(sessionId);
	}
	cancelOAuth(sessionId: string) {
		this.#signIns.cancelOAuth(sessionId);
	}
	cancelOAuthForProvider(providerId: string) {
		this.#signIns.cancelOAuthForProvider(providerId);
	}
	async close() {
		this.#accountModels.cancel();
		await Promise.all([this.cache.close(), this.#signIns.close()]);
	}
}
