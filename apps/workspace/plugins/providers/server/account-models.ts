import type { CredentialStore, MutableModels, Provider } from "@tome/ai";
import { ModelCostSchema } from "@tome/ai/providers/model-schema";
import { openrouterProvider, personalizeOpenRouterCatalog } from "@tome/ai/providers/openrouter";
import { isModelType } from "@tome/ai/utils/model-operations";
import { HttpError } from "@tome/spine/http";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import { Type } from "typebox";
import { Check } from "typebox/value";
import type { SecretBox } from "../../../src/security.js";

const selection = Type.Array(
	Type.Object({
		id: Type.String(),
		contextWindow: Type.Integer({ minimum: 1 }),
		maxTokens: Type.Integer({ minimum: 1 }),
		cost: ModelCostSchema,
	}),
	{ minItems: 1 },
);

const providerId = "openrouter";

function selectedProvider(value: unknown): Provider {
	if (!Check(selection, value)) throw new Error("Invalid saved model selection");
	const available = new Map(value.map((model) => [model.id, model]));
	const provider = openrouterProvider();
	const chat = provider.getModels().flatMap((model) => {
		const limits = available.get(model.id);
		return limits
			? [{ ...model, contextWindow: limits.contextWindow, maxTokens: limits.maxTokens, cost: limits.cost }]
			: [];
	});
	if (!chat.length) throw new Error("No saved models are installed");
	const all = [...chat, ...(provider.getAllModels?.() ?? []).filter((model) => !isModelType(model, "chat"))];
	return { ...provider, getModels: () => chat, getAllModels: () => all };
}

export class AccountModels {
	#pending: AbortController | undefined;
	#active = false;
	constructor(
		private readonly sql: SqliteExecutor,
		private readonly secrets: SecretBox,
		private readonly models: MutableModels,
		private readonly credentials: CredentialStore,
	) {}

	uses(id: string) {
		return id === providerId && this.#active;
	}

	cancel() {
		this.#pending?.abort(new HttpError(409, "The account or model selection changed. Check access again."));
	}

	clear() {
		this.cancel();
		if (this.#active) this.models.setProvider(openrouterProvider());
		this.#active = false;
	}

	async load() {
		const row = await this.sql.get<{ catalog_enc: string | null }>(
			"SELECT catalog_enc FROM tome_app_credentials WHERE provider_id=?",
			providerId,
		);
		if (row?.catalog_enc) {
			try {
				this.models.setProvider(selectedProvider(JSON.parse(this.secrets.decrypt(row.catalog_enc))));
				this.#active = true;
				return;
			} catch {
				process.emitWarning("Could not restore OpenRouter models. Check model access again in Settings.");
			}
		}
		this.clear();
	}

	async change(enabled: boolean) {
		if (!enabled) {
			this.cancel();
			await this.sql.run("UPDATE tome_app_credentials SET catalog_enc=NULL WHERE provider_id=?", providerId);
			this.clear();
			return;
		}
		if (this.#pending) throw new HttpError(409, "Already checking model access.");
		const pending = new AbortController();
		this.#pending = pending;
		const { signal } = pending;
		try {
			const row = await this.sql.get<{ payload_enc: string }>(
				"SELECT payload_enc FROM tome_app_credentials WHERE provider_id=?",
				providerId,
			);
			const credential = await this.credentials.read(providerId, { signal });
			if (!row || !credential) throw new HttpError(409, "Save an OpenRouter key or sign in before checking access.");
			const installed = openrouterProvider().getModels();
			const matches = await personalizeOpenRouterCatalog(installed, {
				credential,
				signal,
				allowNetwork: true,
			}).catch(() => {
				signal.throwIfAborted();
				throw new HttpError(502, "Could not check OpenRouter model access. Try again later.");
			});
			signal.throwIfAborted();
			if (matches === installed)
				throw new HttpError(403, "OpenRouter did not confirm access. Check your key or sign in again.");
			const overrides = matches.flatMap((model) =>
				isModelType(model, "chat")
					? [{ id: model.id, contextWindow: model.contextWindow, maxTokens: model.maxTokens, cost: model.cost }]
					: [],
			);
			if (!overrides.length) throw new HttpError(422, "No chat models on this account match the installed models.");
			const next = selectedProvider(overrides);
			const changed = await this.sql.runCounted(
				"UPDATE tome_app_credentials SET catalog_enc=? WHERE provider_id=? AND payload_enc=?",
				this.secrets.encrypt(JSON.stringify(overrides)),
				providerId,
				row.payload_enc,
			);
			signal.throwIfAborted();
			if (!changed) throw new HttpError(409, "The account changed. Check model access again.");
			this.models.setProvider(next);
			this.#active = true;
		} finally {
			this.#pending = undefined;
		}
	}
}
