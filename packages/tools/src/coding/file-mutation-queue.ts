import type { Context } from "@tome/kit/context";
import { raceWithAbort } from "@tome/kit/platform";
import { type ExecutionEnv, getOrThrow } from "@tome/environments";
import { caseSensitivePaths } from "./tool-paths.ts";

const tails = new Map<string, Promise<void>>();

async function canonicalPathViaExistingParent(env: ExecutionEnv, path: string, context: Context): Promise<string> {
	const result = await env.canonicalPath(path, context);
	if (result.ok) return result.value;
	if (result.error.code === "not_supported") return path;
	if (result.error.code !== "not_found") throw result.error;
	const parent = getOrThrow(await env.joinPath([path, ".."], context));
	if (parent === path || !path.startsWith(parent)) return path;
	const name = path.slice(parent.length + (/[\\/]$/.test(parent) ? 0 : 1));
	return getOrThrow(await env.joinPath([await canonicalPathViaExistingParent(env, parent, context), name], context));
}

export async function withFileMutationQueue<T>(
	env: ExecutionEnv,
	path: string,
	operation: (absolute: string) => Promise<T>,
	context: Context,
): Promise<T> {
	context.abortSignal?.throwIfAborted();
	const rawAbsolute = getOrThrow(await env.absolutePath(path, context));
	const normalized = getOrThrow(await env.joinPath([rawAbsolute], context));
	const canonical = await canonicalPathViaExistingParent(env, normalized, context);
	const caseSensitive = await caseSensitivePaths(env, canonical, context);
	const key = `${env.id}\0${caseSensitive ? canonical : canonical.toLowerCase()}`;
	const previous = tails.get(key) ?? Promise.resolve();
	const gate = Promise.withResolvers<void>();
	const tail = previous.then(() => gate.promise);
	tails.set(key, tail);
	const cleanup = () => {
		if (tails.get(key) === tail) tails.delete(key);
	};
	void tail.then(cleanup, cleanup);
	try {
		await raceWithAbort(previous, context.abortSignal);
		return await operation(rawAbsolute);
	} finally {
		gate.resolve();
	}
}
