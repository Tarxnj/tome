import type { StreamOptions } from "../types.ts";

export function clientKey(provider: string, options?: StreamOptions): string {
	if (options?.apiKey) return options.apiKey;
	for (const [name, value] of Object.entries(options?.headers ?? {}))
		if (["authorization", "cf-aig-authorization"].includes(name.toLowerCase()) && value?.trim()) return "unused";
	throw new Error(`No API key for provider: ${provider}`);
}
