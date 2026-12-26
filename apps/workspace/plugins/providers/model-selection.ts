import type { ModelCatalogue } from "@tome/shared";

/** Keep an explicit choice when it becomes unavailable so a request cannot silently switch accounts. */
export function modelSelection(catalogue: ModelCatalogue, providerId?: string | null, requested?: string | null) {
	const provider = providerId || catalogue.defaultProvider;
	const connection = catalogue.connections.find((item) => item.id === provider);
	const modelId = requested || (connection?.isDefault ? catalogue.defaultModel : connection?.defaultModel) || null;
	const model = connection?.ready ? connection.models.find((item) => item.id === modelId) : undefined;
	return { provider, modelId, connection, model };
}
