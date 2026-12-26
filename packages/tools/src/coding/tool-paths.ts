import type { Context } from "@tome/spine/context";
import { type ExecutionEnv, getOrThrow } from "@tome/environments";

export async function displayToolPath(env: ExecutionEnv, absolute: string, context: Context): Promise<string> {
	const cwd = /^(?:[a-z]:)?[\\/]/i.test(env.cwd) ? env.cwd : getOrThrow(await env.absolutePath(".", context));
	const root = cwd.replace(/[\\/]$/, "");
	const separator = absolute[root.length];
	return absolute.startsWith(root) && (separator === "/" || separator === "\\")
		? absolute.slice(root.length + 1)
		: absolute;
}

export async function resolveReadToolPath(env: ExecutionEnv, path: string, context: Context): Promise<string> {
	const exact = getOrThrow(await env.absolutePath(path, context));
	if (getOrThrow(await env.exists(exact, context))) return exact;
	const supplied = path.startsWith("file://") ? exact : path;
	const requested = await displayToolPath(env, supplied, context);
	const prefix = supplied.slice(0, supplied.length - requested.length);
	const normalized = requested.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ");
	const fallback = /^@[^/\\]+$/.test(path) ? normalized.slice(1) : normalized;
	const candidates = new Set([
		fallback,
		requested.replace(/ (AM|PM)\./gi, "\u202f$1."),
		fallback.replace(/ (AM|PM)\./gi, "\u202f$1."),
		requested.normalize("NFD"),
		fallback.normalize("NFD"),
		requested.replace(/'/g, "\u2019"),
		fallback.replace(/'/g, "\u2019"),
		requested.normalize("NFD").replace(/'/g, "\u2019"),
		fallback.normalize("NFD").replace(/'/g, "\u2019"),
	]);
	candidates.delete(requested);
	for (const spelling of candidates) {
		const candidate = getOrThrow(await env.absolutePath(prefix + spelling, context));
		if (candidate !== exact && getOrThrow(await env.exists(candidate, context))) return candidate;
	}
	return exact;
}
