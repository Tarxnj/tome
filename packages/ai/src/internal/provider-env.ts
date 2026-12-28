import type { ProviderEnv } from "../types.ts";

const ambientValues = new WeakMap<ProviderEnv, Map<string, string | undefined>>();
export function markAmbientProviderEnv(env: ProviderEnv, fields: readonly string[]): ProviderEnv {
	ambientValues.set(env, new Map(fields.map((field) => [field, env[field]])));
	return env;
}
export function isAmbientProviderEnv(env: ProviderEnv | undefined, field: string): boolean {
	if (!env) return false;
	const values = ambientValues.get(env);
	return values?.has(field) === true && values.get(field) === env[field];
}
export function mergeProviderEnv(
	base: ProviderEnv | undefined,
	overrides: ProviderEnv | undefined,
): ProviderEnv | undefined {
	if (!base && !overrides) return undefined;
	const merged = { ...base, ...overrides },
		fields = base && ambientValues.get(base);
	if (fields) {
		const inherited = [...fields.keys()].filter(
			(field) => isAmbientProviderEnv(base, field) && !(overrides && Object.hasOwn(overrides, field)),
		);
		if (inherited.length) markAmbientProviderEnv(merged, inherited);
	}
	return merged;
}
