import { isRecord } from "@tome/core/json";
import {
	type Api,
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
	type ThinkingLevel,
} from "@tome/shared";

import type { TomeDb } from "../../../src/storage/database.js";
import type { CustomProviderRecord } from "./custom-provider-store.js";
import type { SecretBox } from "../../../src/security.js";

import { ProviderSignIns } from "./sign-ins.js";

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
		label: model.name || model.id,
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
	readonly #renewals = new Map<string, Promise<boolean>>();
	readonly #builtinProviderIds = new Set<string>();
	readonly #onEndpointChanged: (() => void) | undefined;

	constructor(options: {
		db: TomeDb;
		credentials: CredentialStore;
		secrets: SecretBox;
		onOAuthUpdate: (session: OAuthSessionState) => void;
		onEndpointChanged?: () => void;
	}) {
		this.#db = options.db;
		this.#credentials = options.credentials;
		this.#secrets = options.secrets;
		this.#signIns = new ProviderSignIns(options.onOAuthUpdate);
		this.#onEndpointChanged = options.onEndpointChanged;
		this.models = builtinModels({ credentials: this.#credentials });
		this.models.setProvider(anthropicProvider({ claudeCodeToolNames: false }));
		for (const p of this.models.getProviders()) {
			this.#builtinProviderIds.add(p.id);
		}
	}

	async init(): Promise<void> {
		const custom = await this.#db.customProviders.list();
		for (const { id } of this.models.getProviders()) {
			if (!this.#builtinProviderIds.has(id) && !custom.some((record) => record.id === id))
				this.models.deleteProvider(id);
		}
		for (const record of custom) {
			try {
				this.models.setProvider(buildCustomProvider(record, this.#secrets));
			} catch {
				if (!this.#builtinProviderIds.has(record.id)) this.models.deleteProvider(record.id);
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

	async getCatalogue(): Promise<ModelCatalogue> {
		const settings = await this.#db.getSettings();
		const storedCreds = await this.#credentials.list();
		const credMap = new Map(storedCreds.map((c) => [c.providerId, c.type]));
		const customList = await this.#db.customProviders.list();
		const customMap = new Map(customList.map((c) => [c.id, c]));

		const connections: CatalogueConnection[] = [];
		const seenProviders = new Set<string>();

		for (const provider of this.models.getProviders()) {
			const customRecord = customMap.get(provider.id);
			const storedType = credMap.get(provider.id);
			const check = customRecord ? undefined : await this.models.checkAuth(provider.id);
			if (!customRecord && !storedType && !check) continue;

			seenProviders.add(provider.id);
			let connectionError: string | undefined;
			if (storedType === "oauth") {
				const credential = await this.#credentials.read(provider.id);
				if (credential?.type !== "oauth") {
					connectionError = "Reconnect to restore this sign-in.";
				} else if (credential.expires <= Date.now()) {
					try {
						if (!(await this.#renewSignIn(provider.id))) connectionError = "Reconnect to restore this sign-in.";
					} catch {
						connectionError = "The sign-in expired and renewal failed. Retry or reconnect.";
					}
				}
			}
			const rawModels = this.models.getModels(provider.id);
			const models = [...rawModels].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map(mapRuntimeModel);
			const catalogMeta = providerCatalogEntry(provider.id);
			const login: CatalogueConnection["login"] = customRecord
				? "endpoint"
				: storedType === "oauth"
					? "oauth"
					: storedType === "api_key"
						? "api-key"
						: "env";

			const defaultModel =
				customRecord?.defaultModel ??
				(catalogMeta && models.some((m) => m.id === catalogMeta.defaultModel)
					? catalogMeta.defaultModel
					: (models[0]?.id ?? null));

			connections.push({
				id: provider.id,
				provider: provider.id,
				label: customRecord?.name ?? catalogMeta?.name ?? provider.name,
				mark: catalogMeta?.mark ?? null,
				login,
				ready: models.length > 0 && !connectionError,
				...(connectionError ? { error: connectionError } : {}),
				isDefault: settings.defaultProvider === provider.id,
				defaultModel,
				...(customRecord ? { baseUrl: customRecord.baseUrl } : {}),
				models,
			});
		}

		let defaultProvider = settings.defaultProvider;
		let defaultModel = settings.defaultModel;
		if (!defaultProvider || !seenProviders.has(defaultProvider)) {
			const first = connections[0];
			defaultProvider = first?.id ?? null;
			defaultModel = first?.defaultModel ?? null;
			if (first) {
				first.isDefault = true;
			}
		} else if (!defaultModel) {
			const currentConn = connections.find((c) => c.id === defaultProvider);
			defaultModel = currentConn?.defaultModel ?? null;
		}

		return {
			connections,
			defaultProvider,
			defaultModel,
			defaultThinking: settings.defaultThinking,
			needsSetup: !connections.some((connection) => connection.ready),
		};
	}

	async resolveModelRef(overrides?: {
		provider?: string | null;
		modelId?: string | null;
		thinkingLevel?: ThinkingLevel | null;
	}): Promise<{ provider: string; modelId: string; thinkingLevel: ThinkingLevel } | null> {
		const catalogue = await this.getCatalogue();
		const providerId = overrides?.provider || catalogue.defaultProvider;
		if (!providerId) return null;
		const conn = catalogue.connections.find((c) => c.id === providerId);
		if (!conn?.ready) return null;
		const modelId =
			(overrides?.modelId && conn.models.some((m) => m.id === overrides.modelId) ? overrides.modelId : null) ??
			(conn.id === catalogue.defaultProvider ? catalogue.defaultModel : null) ??
			conn.defaultModel ??
			conn.models[0]?.id;
		const model = conn.models.find((item) => item.id === modelId);
		if (!model) return null;
		const requested = overrides?.thinkingLevel ?? catalogue.defaultThinking;
		const effort = requested && model.efforts.includes(requested) ? requested : (model.defaultEffort ?? "off");
		return {
			provider: conn.id,
			modelId: model.id,
			thinkingLevel: effort,
		};
	}

	async #recordConnection(providerId: string, providerName: string, method: "api_key" | "oauth") {
		const oauth = method === "oauth";
		const settings = await this.#db.getSettings();
		const catalogMeta = providerCatalogEntry(providerId);
		const models = this.models.getModels(providerId);
		const pickedModel =
			(catalogMeta && models.some((m) => m.id === catalogMeta.defaultModel)
				? catalogMeta.defaultModel
				: models[0]?.id) ?? null;
		if (!settings.defaultProvider) {
			await this.#db.updateSettings({
				defaultProvider: providerId,
				defaultModel: pickedModel,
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
		if (!trimmed) throw new Error("API key cannot be empty.");
		const provider = this.models.getProvider(providerId);
		if (!provider) throw new Error(`Unknown provider "${providerId}".`);
		if (!provider.auth.apiKey)
			throw new Error(`Provider "${provider.name}" uses OAuth sign-in instead of an API key.`);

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
		let parsed: URL;
		try {
			parsed = new URL(baseUrl);
		} catch {
			throw new Error("Base URL must be a valid http:// or https:// address.");
		}
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			throw new Error("Base URL must start with http:// or https://.");
		}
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
		try {
			const res = await fetch(`${clean}/models`, {
				headers: apiKey?.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {},
				signal: AbortSignal.timeout(4_000),
			});
			if (!res.ok) return [];
			const result: unknown = await res.json();
			if (!isRecord(result) || !Array.isArray(result.data)) return [];
			const models: string[] = [];
			for (const entry of result.data) {
				if (!isRecord(entry) || typeof entry.id !== "string") continue;
				const id = entry.id.trim();
				if (id) models.push(id);
				if (models.length === 64) break;
			}
			return models;
		} catch {
			return [];
		}
	}

	async removeConnection(providerId: string): Promise<ModelCatalogue> {
		this.cancelOAuthForProvider(providerId);
		await this.#credentials.delete(providerId);
		const deletedCustom = await this.#db.customProviders.delete(providerId);
		if (deletedCustom) {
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
		if (!conn) throw new Error(`Provider "${providerId}" is not connected.`);
		const resolvedModel =
			(modelId && conn.models.some((m) => m.id === modelId) ? modelId : null) ??
			conn.defaultModel ??
			conn.models[0]?.id ??
			null;
		await this.#db.updateSettings({
			defaultProvider: conn.id,
			defaultModel: resolvedModel,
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
		this.#signIns.close();
	}
}
