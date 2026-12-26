import { isTimerInterval, raceWithAbort } from "@tome/spine/platform";
import { notifyObserver } from "@tome/spine/observer";
import { type FSWatcher, existsSync, realpathSync, statSync, watch } from "node:fs";
import { registerHooks } from "node:module";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Extension, Registry } from "./agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import {
	createExtensionReloader,
	type ExtensionReloader,
	type ExtensionReloadResult,
	isExtensionLike,
} from "./hot-reload.ts";

let moduleImportCounter = 0;

async function extractExtensionsFromExport<T extends ToolRegistration>(raw: unknown): Promise<readonly Extension<T>[]> {
	const value: unknown = typeof raw === "function" ? await raw() : raw;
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
	signal?: AbortSignal,
): Promise<readonly Extension<T>[]> {
	const entry = pathToFileURL(realpathSync(filePath));
	if (!fresh) return readExports<T>(filePath, await import(entry.href));
	const revision = `${++moduleImportCounter}_${Date.now()}`;
	entry.searchParams.set("tome_reload", revision);
	const modules = new Set([entry.href]);
	const track = (url: URL) => {
		if (!files || url.pathname.includes("/node_modules/")) return;
		const path = fileURLToPath(url);
		if (!files.has(path)) files.set(path, fileVersion(path));
	};
	const hook = registerHooks({
		resolve(specifier, context, next) {
			if (!context.parentURL || !modules.has(context.parentURL) || !specifier.startsWith("."))
				return next(specifier, context);
			// Resolution itself can fail while a build is creating a new helper.
			const requested = new URL(specifier, context.parentURL);
			track(requested);
			const result = next(specifier, context);
			if (!result.url.startsWith("file:")) return result;
			const url = new URL(result.url);
			if (url.pathname.includes("/node_modules/")) return result;
			if (url.pathname !== requested.pathname) track(url);
			url.searchParams.set("tome_reload", revision);
			modules.add(url.href);
			return { ...result, url: url.href };
		},
	});
	try {
		const loaded = import(entry.href).then((mod) => readExports<T>(filePath, mod));
		return await raceWithAbort(loaded, signal);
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

export interface ExtensionWatcher<T extends ToolRegistration = ToolRegistration> extends ExtensionReloader<T> {
	close(): void;
}

export async function watchExtensionModules<T extends ToolRegistration = ToolRegistration>(
	options: WatchExtensionsOptions<T>,
): Promise<ExtensionWatcher<T>> {
	const debounceMs = options.debounceMs ?? 75;
	if (debounceMs !== 0 && !isTimerInterval(debounceMs))
		throw new RangeError("debounceMs must be a nonnegative integer within the host timer range");
	const controller = new AbortController();
	const { signal } = controller;
	const report = (error: unknown) => {
		if (!signal.aborted) notifyObserver(() => options.onError?.(error));
	};
	const resolvedPaths = options.paths.map((p) => realpathSync(p));

	let watchedFiles = new Set<string>();
	let loadedPaths: string[] = [];
	let startupCheck: ReturnType<typeof setTimeout> | undefined;
	const watchers = new Map<string, { watcher: FSWatcher; device: bigint; inode: bigint }>();
	function observe(files: Map<string, string | undefined>) {
		// A failed import may have discovered a helper that needs its own repair.
		watchedFiles = new Set([...loadedPaths, ...files.keys()]);
		const directories = new Set<string>();
		for (const path of watchedFiles) {
			const dir = dirname(path);
			if (!directories.has(dir) && !existsSync(dir)) watchedFiles.add(dir);
			else directories.add(dir);
		}
		for (const dir of new Set([...directories, ...watchers.keys()])) {
			const prior = watchers.get(dir);
			const target = directories.has(dir) ? statSync(dir, { bigint: true }) : undefined;
			if (prior) {
				if (target && prior.device === target.dev && prior.inode === target.ino) continue;
				prior.watcher.close();
				watchers.delete(dir);
			}
			if (!target) continue;
			const watcher = watch(dir, (type, name) => {
				if (!name || watchedFiles.has(resolve(dir, name)) || (type === "rename" && name === basename(dir)))
					trigger();
			});
			watcher.on("error", report);
			watcher.unref();
			watchers.set(dir, { watcher, device: target.dev, inode: target.ino });
		}
		// Directory events can miss edits during import and watcher startup.
		clearTimeout(startupCheck);
		startupCheck = setTimeout(() => {
			try {
				for (const [path, version] of files) {
					if (fileVersion(path) !== version) return trigger();
				}
			} catch (error) {
				report(error);
			}
		}, 250).unref();
	}
	const reloader = createExtensionReloader<T>({
		registry: options.registry,
		signal,
		load: async () => {
			const all: Extension<T>[] = [];
			const files = new Map(resolvedPaths.map((path) => [path, fileVersion(path)]));
			try {
				for (const filePath of resolvedPaths) {
					const loaded = await importExtension<T>(filePath, true, files, signal);
					signal.throwIfAborted();
					all.push(...loaded);
				}
				loadedPaths = [...files.keys()];
				return all;
			} finally {
				if (!signal.aborted && loadedPaths.length) observe(files);
			}
		},
		...(options.onReload === undefined ? {} : { onReload: options.onReload }),
		onError: report,
	});

	let timer: ReturnType<typeof setTimeout> | undefined;
	const trigger = () => {
		if (signal.aborted) return;
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			notifyObserver(reloader.reload);
		}, debounceMs);
	};

	function close() {
		controller.abort(new Error("Extension watcher closed"));
		clearTimeout(startupCheck);
		clearTimeout(timer);
		for (const { watcher } of watchers.values()) watcher.close();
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
