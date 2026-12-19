import { notifyObserver } from "@tome/core/watch";
import { type FSWatcher, realpathSync, statSync, watch } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Extension, Registry } from "./agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import { createExtensionReloader, type ExtensionReloadResult, isExtensionLike } from "./hot-reload.ts";

let moduleImportCounter = 0;

async function extractExtensionsFromExport<T extends ToolRegistration>(raw: unknown): Promise<readonly Extension<T>[]> {
	const value = typeof raw === "function" ? await (raw as () => unknown)() : raw;
	if (Array.isArray(value)) {
		const out: Extension<T>[] = [];
		for (const item of value) {
			if (!isExtensionLike<T>(item)) {
				throw new TypeError("Module exported an array containing a non-extension value");
			}
			out.push(item);
		}
		return out;
	}
	if (isExtensionLike<T>(value)) {
		return [value];
	}
	throw new TypeError("Module must export an Extension, Extension[], or factory returning one");
}

/**
 * Dynamically import an ESM extension module with cache-busting so file edits take effect immediately.
 * Accepts `export default`, `export const extension`, or `export const extensions` (or sync/async factories).
 */
export async function loadExtensionModule<T extends ToolRegistration = ToolRegistration>(
	filePath: string,
	options: { readonly cacheBust?: boolean } = {},
): Promise<readonly Extension<T>[]> {
	return importExtension<T>(filePath, options.cacheBust !== false);
}

function fileVersion(path: string) {
	const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
	return stat && [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

async function importExtension<T extends ToolRegistration>(
	filePath: string,
	fresh: boolean,
	files?: Map<string, string | undefined>,
): Promise<readonly Extension<T>[]> {
	const entry = pathToFileURL(realpathSync(filePath));
	if (!fresh) return readExports<T>(filePath, await import(entry.href));
	const revision = `${++moduleImportCounter}_${Date.now()}`;
	entry.searchParams.set("tome_reload", revision);
	const modules = new Set([entry.href]);
	const hook = registerHooks({
		resolve(specifier, context, next) {
			const result = next(specifier, context);
			if (
				!context.parentURL ||
				!modules.has(context.parentURL) ||
				!specifier.startsWith(".") ||
				!result.url.startsWith("file:")
			)
				return result;
			const url = new URL(result.url);
			if (url.pathname.includes("/node_modules/")) return result;
			if (files) {
				const path = fileURLToPath(url);
				if (!files.has(path)) files.set(path, fileVersion(path));
			}
			url.searchParams.set("tome_reload", revision);
			modules.add(url.href);
			return { ...result, url: url.href };
		},
	});
	try {
		return await readExports<T>(filePath, await import(entry.href));
	} finally {
		hook.deregister();
	}
}

async function readExports<T extends ToolRegistration>(
	filePath: string,
	mod: Record<string, unknown>,
): Promise<readonly Extension<T>[]> {
	if ("extensions" in mod && mod.extensions !== undefined) {
		return extractExtensionsFromExport<T>(mod.extensions);
	}
	if ("extension" in mod && mod.extension !== undefined) {
		return extractExtensionsFromExport<T>(mod.extension);
	}
	if ("default" in mod && mod.default !== undefined) {
		return extractExtensionsFromExport<T>(mod.default);
	}
	throw new Error(`Extension module "${filePath}" must export default, extension, or extensions`);
}

export type WatchExtensionsOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly registry: Registry<T>;
	readonly paths: readonly string[];
	readonly debounceMs?: number;
	readonly onReload?: (result: ExtensionReloadResult<T>) => void;
	readonly onError?: (error: unknown) => void;
};

export interface ExtensionWatcher<T extends ToolRegistration = ToolRegistration> {
	reload(): Promise<ExtensionReloadResult<T>>;
	managed(): readonly string[];
	close(): void;
}

export async function watchExtensionModules<T extends ToolRegistration = ToolRegistration>(
	options: WatchExtensionsOptions<T>,
): Promise<ExtensionWatcher<T>> {
	const debounceMs = Math.max(0, options.debounceMs ?? 75);
	const resolvedPaths = options.paths.map((p) => realpathSync(p));

	let watchedFiles = new Map<string, string | undefined>();
	let startupCheck: ReturnType<typeof setTimeout> | undefined;
	const watchers = new Map<string, FSWatcher>();
	const reloader = createExtensionReloader<T>({
		registry: options.registry,
		load: async () => {
			const all: Extension<T>[] = [];
			const files = new Map(resolvedPaths.map((path) => [path, fileVersion(path)]));
			for (const filePath of resolvedPaths) {
				const loaded = await importExtension<T>(filePath, true, files);
				all.push(...loaded);
			}
			if (!closed) {
				const directories = new Set([...files.keys()].map(dirname));
				for (const dir of directories) {
					if (watchers.has(dir)) continue;
					const watcher = watch(dir, (_type, name) => {
						if (!name || watchedFiles.has(resolve(dir, name))) trigger();
					});
					watcher.on("error", (error) => notifyObserver(() => options.onError?.(error)));
					watcher.unref();
					watchers.set(dir, watcher);
				}
				for (const [dir, watcher] of watchers) {
					if (!directories.has(dir)) {
						watcher.close();
						watchers.delete(dir);
					}
				}
				watchedFiles = files;
				// Directory events can miss edits during import and watcher startup.
				clearTimeout(startupCheck);
				startupCheck = setTimeout(() => {
					try {
						for (const [path, version] of files) {
							if (fileVersion(path) !== version) return trigger();
						}
					} catch (error) {
						notifyObserver(() => options.onError?.(error));
					}
				}, 250).unref();
			}
			return all;
		},
		...(options.onReload === undefined ? {} : { onReload: options.onReload }),
		...(options.onError === undefined ? {} : { onError: options.onError }),
	});

	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const trigger = () => {
		if (closed) return;
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			if (!closed) {
				void reloader.reload().catch(() => {});
			}
		}, debounceMs);
	};

	function close() {
		closed = true;
		clearTimeout(startupCheck);
		clearTimeout(timer);
		for (const watcher of watchers.values()) watcher.close();
		watchers.clear();
	}
	try {
		await reloader.reload();
	} catch (error) {
		close();
		throw error;
	}
	return { reload: reloader.reload, managed: reloader.managed, close };
}
