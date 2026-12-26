import { cancelStream } from "@tome/ai/utils/abort";
import { isRecord } from "@tome/spine/json";
import { HttpError } from "@tome/spine/http";
import {
	type Api,
	type Credential,
	type CredentialStore,
	createProvider,
	getSupportedThinkingLevels,
	type Model,
	type MutableModels,
	type Provider,
} from "@tome/ai";
import { openAICompletionsApi } from "@tome/ai/api/openai/chat-completions.lazy";
import { builtinModels } from "@tome/ai/providers/all";
import { anthropicProvider } from "@tome/ai/providers/anthropic";
import {
	type CatalogueConnection,
	type ModelCatalogue,
	type ModelOption,
	type OAuthSessionState,
	providerCatalogEntry,
	parseServiceUrl,
	type ThinkingLevel,
	type ModelDefaults,
} from "@tome/shared";

import type { TomeDb } from "../../../src/storage/database.js";
import type { CustomProviderRecord } from "./custom-provider-store.js";
import type { SecretBox } from "../../../src/security.js";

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

function chatOptions(models: readonly Model<Api>[]) {
	const options = [...models].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map(mapRuntimeModel);
	for (const [name, matches] of Map.groupBy(options, (model) => model.label)) {
		if (matches.length < 2) continue;
		for (const model of matches) {
			if (model.id === name) continue;
			model.note = model.note ? `${name} · ${model.note}` : name;
			model.label = model.id;
		}
	}
	return options;
}

function defaultModelId(models: ModelOption[], preferred: string | undefined): string | null {
	return models.find((model) => model.id === preferred)?.id ?? models[0]?.id ?? null;
}

function buildCustomProvider(record: CustomProviderRecord, secrets: SecretBox): Provider<"openai-completions"> {
	const apiKey = record.apiKeyEnc ? secrets.decrypt(record.apiKeyEnc) : undefined;
	const modelIds = record.models.length > 0 ? record.models : [record.defaultModel];
	const models: Model<"openai-completions">[] = modelIds.map((id) => ({
		id,
		name: id,
		api: "openai-completions",
		provider: record.id,
		baseUrl: record.baseUrl,
		reasoning: /r1|reason|think|o1|o3|o4|qwen3/i.test(id),
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 16_384,
	}));
	return createProvider<"openai-completions">({
		id: record.id,
		name: record.name,
		baseUrl: record.baseUrl,
		models,
		api: openAICompletionsApi(),
		auth: {
			apiKey: {
				name: `${record.name} key`,
				async resolve() {
					return {
						auth: { apiKey: apiKey || "local-no-key", baseUrl: record.baseUrl },
						source: "custom endpoint",
					};
				},
			},
		},
	});
}

/** Manages provider accounts and credentials for the workspace. */
export class AuthManager {
	readonly models: MutableModels;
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
	}) {
		this.#db = options.db;
		this.#credentials = options.credentials;
		this.#secrets = options.secrets;
		this.#signIns = new ProviderSignIns(options.onOAuthUpdate);
		this.#onEndpointChanged = options.onEndpointChanged;
		this.models = builtinModels({ credentials: this.#credentials });
		this.#accountModels = new AccountModels(this.#db.sqlite, this.#secrets, this.models, this.#credentials);
		this.models.setProvider(anthropicProvider({ claudeCodeToolNames: false }));
		for (const p of this.models.getProviders()) {
			this.#builtinProviderIds.add(p.id);
		}
	}

	async #endpoints() {
		const endpoints = new Map<string, CustomProviderRecord>();
		for (const record of await this.#db.customProviders.list()) {
			if (!this.#builtinProviderIds.has(record.id)) endpoints.set(record.id, record);
		}
		return endpoints;
	}

	async init(): Promise<void> {
		await this.#accountModels.load();
		const custom = await this.#endpoints();
		for (const { id } of this.models.getProviders()) {
			if (!this.#builtinProviderIds.has(id) && !custom.has(id)) this.models.deleteProvider(id);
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
		const [storedCreds, customMap] = await Promise.all([this.#credentials.list(), this.#endpoints()]);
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
			const available = connectionError
				? []
				: await this.models.getAllAvailable(provider.id).catch(() => {
						connectionError = "Could not check model access. Reconnect this account.";
						return [];
					});
			const chat: Model<Api>[] = [];
			const specialists = { image: 0, classifier: 0 };
			for (const model of available) {
				if (model.type === "image" || model.type === "classifier") {
					if (supportsSpecialist(provider, model)) specialists[model.type]++;
				} else chat.push(model);
			}
			const models = chatOptions(chat);
			const hasSpecialists = specialists.image + specialists.classifier > 0;
			// Losing access to a selected chat account must not silently switch providers.
			const toolsOnly = hasSpecialists && !provider.getModels().length;
			if (!models.length && !toolsOnly) {
				if (!connectionError && !customRecord && !storedType && !hasSpecialists) continue;
				connectionError ??= "No chat models are available. Check model access or reconnect this account.";
			}
			const catalogMeta = providerCatalogEntry(provider.id);
			const login: CatalogueConnection["login"] = customRecord
				? "endpoint"
				: storedType === "oauth"
					? "oauth"
					: storedType === "api_key"
						? "api-key"
						: "env";

			connections.push({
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
				defaultModel: defaultModelId(models, customRecord?.defaultModel ?? catalogMeta?.defaultModel),
				...(customRecord ? { baseUrl: customRecord.baseUrl } : {}),
				models,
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
		this.#forgetAccountModels(providerId);
		const oauth = method === "oauth";
		const settings = await this.#db.getSettings();
		const catalogMeta = providerCatalogEntry(providerId);
		if (!settings.defaultProvider) {
			const models = await this.models.getAvailable(providerId);
			if (models.length)
				await this.#db.updateSettings({
					defaultProvider: providerId,
					defaultModel: defaultModelId(chatOptions(models), catalogMeta?.defaultModel),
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
		if (!provider.auth.apiKey)
			throw new HttpError(400, `Provider "${provider.name}" uses OAuth sign-in instead of an API key.`);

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
		models?: string[];
	}): Promise<ModelCatalogue> {
		if (this.#builtinProviderIds.has(input.id)) {
			throw new Error(
				`Provider ID "${input.id}" is reserved for a built-in provider. Choose a different endpoint name.`,
			);
		}
		const baseUrl = input.baseUrl.trim().replace(/\/+$/, "");
		if (!parseServiceUrl(baseUrl)) throw new Error("Base URL must use HTTP or HTTPS without embedded credentials.");
		const discovered = input.models?.filter(Boolean) ?? [];
		if (discovered.length === 0) {
			const fetched = await this.discoverEndpointModels(baseUrl, input.apiKey);
			discovered.push(...fetched);
		}
		const defaultModel = input.defaultModel.trim() || discovered[0] || "";
		if (!defaultModel) {
			throw new Error("Specify a model ID (or make sure the endpoint lists models at /models).");
		}
		const uniqueModels = Array.from(new Set([defaultModel, ...discovered]));
		const record = await this.#db.customProviders.upsert({
			id: input.id,
			name: input.name.trim() || input.id,
			baseUrl,
			apiKeyEnc: input.apiKey?.trim() ? this.#secrets.encrypt(input.apiKey.trim()) : null,
			defaultModel,
			models: uniqueModels,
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
			decision: `Loaded ${uniqueModels.length} model(s)`,
		});
		return this.getCatalogue();
	}

	async discoverEndpointModels(baseUrl: string, apiKey?: string): Promise<string[]> {
		const clean = baseUrl.trim().replace(/\/+$/, "");
		if (!parseServiceUrl(clean)) return [];
		try {
			const res = await fetch(`${clean}/models`, {
				headers: apiKey?.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {},
				signal: AbortSignal.timeout(4_000),
			});
			if (!res.ok) {
				cancelStream(res.body);
				return [];
			}
			const result: unknown = await res.json();
			if (!isRecord(result) || !Array.isArray(result.data)) return [];
			const models = new Set<string>();
			for (const entry of result.data) {
				if (!isRecord(entry) || typeof entry.id !== "string") continue;
				const id = entry.id.trim();
				if (id) models.add(id);
				if (models.size === 64) break;
			}
			return Array.from(models);
		} catch {
			return [];
		}
	}

	#forgetAccountModels(providerId: string) {
		if (providerId !== "openrouter") return;
		this.#accountModels.clear();
		this.#onEndpointChanged?.();
	}

	async setAccountModels(enabled: boolean) {
		await this.#accountModels.change(enabled);
		this.#onEndpointChanged?.();
		return this.getCatalogue();
	}

	async removeConnection(providerId: string): Promise<ModelCatalogue> {
		this.cancelOAuthForProvider(providerId);
		await this.#credentials.delete(providerId);
		this.#forgetAccountModels(providerId);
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
		if (!provider?.auth.oauth) throw new Error(`Provider "${providerId}" does not support browser OAuth sign-in.`);
		return this.#signIns.start(providerId, async (interaction) => {
			await this.models.login(providerId, "oauth", interaction, { agentName: "tome" });
			interaction.signal?.throwIfAborted();
			await this.#recordConnection(providerId, provider.name, "oauth");
		});
	}
	submitOAuthCode(sessionId: string, code: string) {
		return this.#signIns.submitOAuthCode(sessionId, code);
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
	close() {
		this.#accountModels.cancel();
		this.#signIns.close();
	}
}
