import type { ProviderClassifier, ProviderEnv, ProviderStreams } from "../types.ts";

export function resolveCloudflareModel<M extends { baseUrl: string }>(model: M, env: ProviderEnv | undefined): M {
	if (!env) return model;
	const seen = new Map<string, string | undefined>();
	const baseUrl = model.baseUrl.replace(
		/\{(CLOUDFLARE_ACCOUNT_ID|CLOUDFLARE_GATEWAY_ID)\}/g,
		(match, name: string) => {
			let value: string | undefined;
			if (seen.has(name)) {
				value = seen.get(name);
			} else {
				value = env[name]?.trim();
				seen.set(name, value);
			}
			return value ? encodeURIComponent(value) : match;
		},
	);
	return baseUrl === model.baseUrl ? model : { ...model, baseUrl };
}
export function cloudflareStreams(api: ProviderStreams): ProviderStreams {
	const fetchDeferred = api.fetchDeferred?.bind(api),
		cancelDeferred = api.cancelDeferred?.bind(api);
	return {
		stream: (model, context, options) => api.stream(resolveCloudflareModel(model, options?.env), context, options),
		streamSimple: (model, context, options) =>
			api.streamSimple(resolveCloudflareModel(model, options?.env), context, options),
		...(fetchDeferred
			? {
					fetchDeferred: (model, handle, options) =>
						fetchDeferred(resolveCloudflareModel(model, options?.env), handle, options),
				}
			: {}),
		...(cancelDeferred
			? {
					cancelDeferred: (model, handle, options) =>
						cancelDeferred(resolveCloudflareModel(model, options?.env), handle, options),
				}
			: {}),
	};
}
export function cloudflareClassifier(api: ProviderClassifier): ProviderClassifier {
	return {
		classify: (model, context, options) =>
			api.classify(resolveCloudflareModel(model, options?.env), context, options),
	};
}
