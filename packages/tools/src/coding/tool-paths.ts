import type { Context } from "@tome/core/context";
import { type ExecutionEnv, getOrThrow } from "@tome/environments";

export async function resolveToolPath(env: ExecutionEnv, path: string, context: Context): Promise<string> {
	return getOrThrow(await env.absolutePath(path, context));
}

export function displayToolPath(env: ExecutionEnv, absolute: string): string {
	const root = env.cwd.replace(/[\\/]$/, "");
	const separator = absolute[root.length];
	return absolute.startsWith(root) && (separator === "/" || separator === "\\")
		? absolute.slice(root.length + 1)
		: absolute;
}

export async function resolveReadToolPath(env: ExecutionEnv, path: string, context: Context): Promise<string> {
	const exact = await resolveToolPath(env, path, context);
	if (getOrThrow(await env.exists(exact, context))) return exact;
	const normalized = path.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ");
	const stripped = /^@[^/\\]+$/.test(normalized) ? normalized.slice(1) : normalized;
	const fallback = getOrThrow(await env.absolutePath(stripped, context));
	const candidates = new Set([
		fallback,
		exact.replace(/ (AM|PM)\./gi, "\u202f$1."),
		fallback.replace(/ (AM|PM)\./gi, "\u202f$1."),
		exact.normalize("NFD"),
		fallback.normalize("NFD"),
		exact.replace(/'/g, "\u2019"),
		fallback.replace(/'/g, "\u2019"),
		exact.normalize("NFD").replace(/'/g, "\u2019"),
		fallback.normalize("NFD").replace(/'/g, "\u2019"),
	]);
	for (const candidate of candidates) {
		if (candidate !== exact && getOrThrow(await env.exists(candidate, context))) return candidate;
	}
	return exact;
}
