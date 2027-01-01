import type { Context } from "@tome/kit/context";
import { type ExecutionEnv, getOrThrow } from "@tome/environments";

export interface FileToolOptions {
	readonly resolvePath?: (path: string, env: ExecutionEnv, context: Context) => string | Promise<string>;
}

export async function caseSensitivePaths(env: ExecutionEnv, path: string, context: Context): Promise<boolean> {
	return env.pathCaseSensitive ? getOrThrow(await env.pathCaseSensitive(path, context)) : true;
}

export async function checkedPath(
	env: ExecutionEnv,
	path: string,
	context: Context,
	options: FileToolOptions,
): Promise<string> {
	context.abortSignal?.throwIfAborted();
	const absolute = getOrThrow(await env.absolutePath(path, context));
	return options.resolvePath ? options.resolvePath(absolute, env, context) : absolute;
}

export async function displayToolPath(env: ExecutionEnv, absolute: string, context: Context): Promise<string> {
	const cwd = /^(?:[a-z]:)?[\\/]/i.test(env.cwd) ? env.cwd : getOrThrow(await env.absolutePath(".", context));
	const root = cwd.replace(/[\\/]$/, "");
	const separator = absolute[root.length];
	return absolute.startsWith(root) && (separator === "/" || separator === "\\")
		? absolute.slice(root.length + 1)
		: absolute;
}

export async function resolveReadToolPath(
	env: ExecutionEnv,
	path: string,
	context: Context,
	options: FileToolOptions = {},
): Promise<string> {
	const exact = await checkedPath(env, path, context, options);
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
		const candidate = await checkedPath(env, prefix + spelling, context, options);
		if (candidate !== exact && getOrThrow(await env.exists(candidate, context))) return candidate;
	}
	return exact;
}
