import { isTimerInterval, raceWithAbort } from "../platform.ts";
import { notifyObserver } from "../state/observer.ts";
import { type FSWatcher, existsSync, realpathSync, statSync, watch } from "node:fs";
import { registerHooks } from "node:module";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { coalesceReload } from "../state/reload.ts";

let moduleImportCounter = 0;
type ModuleReader<T> = (path: string, exports: Readonly<Record<string, unknown>>) => T | Promise<T>;

/** Import a trusted local module and validate its exports. Bypass the ESM cache for relative helpers by default. */
export function loadModule<T>(
	path: string,
	read: ModuleReader<T>,
	options: { readonly cacheBust?: boolean; readonly signal?: AbortSignal } = {},
): Promise<T> {
	return importWatched(read, path, options.cacheBust !== false, undefined, options.signal);
}

function fileVersion(path: string) {
	const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
	return stat && [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

async function importWatched<T>(
	read: ModuleReader<T>,
	filePath: string,
	fresh: boolean,
	files?: Map<string, string | undefined>,
	signal?: AbortSignal,
): Promise<T> {
	signal?.throwIfAborted();
	const entry = pathToFileURL(realpathSync(filePath));
	async function evaluate() {
		const namespace: Record<string, unknown> = await import(entry.href);
		signal?.throwIfAborted();
		return read(filePath, namespace);
	}
	if (!fresh) return raceWithAbort(evaluate(), signal);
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
		return await raceWithAbort(evaluate(), signal);
	} finally {
		hook.deregister();
	}
}

export interface WatchModulesOptions<T, R> {
	readonly paths: readonly string[];
	readonly signal?: AbortSignal;
	readonly debounceMs?: number;
	readonly read: ModuleReader<T>;
	/** Publish all candidates together. Check the signal before committing an asynchronous change. */
	readonly apply: (items: readonly T[], signal: AbortSignal) => R | Promise<R>;
	readonly onError?: (error: unknown) => void;
}

export interface ModuleWatcher<R> {
	reload(): Promise<R>;
	close(): void;
}

/** Load trusted modules once, then follow edits to their entries and relative imports. */
export async function watchModules<T, R>(options: WatchModulesOptions<T, R>): Promise<ModuleWatcher<R>> {
	const debounceMs = options.debounceMs ?? 75;
	if (debounceMs !== 0 && !isTimerInterval(debounceMs))
		throw new RangeError("debounceMs must be a nonnegative integer within the host timer range");
	const controller = new AbortController();
	const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
	signal.throwIfAborted();
	const report = (error: unknown) => {
		if (!signal.aborted) notifyObserver(() => options.onError?.(error));
	};
	const resolvedPaths = options.paths.map((p) => realpathSync(p));

	let watchedFiles = new Map<string, string | undefined>();
	let loadedPaths: string[] = [];
	let startupCheck: ReturnType<typeof setTimeout> | undefined;
	let loading = false;
	const watchers = new Map<string, { watcher: FSWatcher; device: bigint; inode: bigint }>();
	function observe(files: Map<string, string | undefined>) {
		// A failed import may have discovered a helper that needs its own repair.
		for (const path of loadedPaths) {
			if (!files.has(path)) files.set(path, fileVersion(path));
		}
		watchedFiles = files;
		const directories = new Set<string>();
		for (const path of watchedFiles.keys()) {
			const dir = dirname(path);
			if (!directories.has(dir) && !existsSync(dir)) watchedFiles.set(dir, undefined);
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
		startupCheck = setTimeout(() => checkInputs(trigger), 250).unref();
	}
	// Directory notifications can arrive after the edit has already been applied.
	function checkInputs(changed: () => void) {
		// A pending load checks its new inputs after publication, including edits made during apply.
		if (loading) return;
		try {
			for (const [path, version] of watchedFiles) {
				if (fileVersion(path) !== version) return changed();
			}
		} catch (error) {
			report(error);
		}
	}
	const reload = coalesceReload(async (): Promise<R> => {
		signal.throwIfAborted();
		loading = true;
		try {
			const files = new Map(resolvedPaths.map((path) => [path, fileVersion(path)]));
			try {
				const all: T[] = [];
				for (const path of resolvedPaths) {
					all.push(await importWatched(options.read, path, true, files, signal));
					signal.throwIfAborted();
				}
				const result = await options.apply(all, signal);
				loadedPaths = [...files.keys()];
				return result;
			} finally {
				if (!signal.aborted && loadedPaths.length) observe(files);
			}
		} catch (error) {
			report(error);
			throw error;
		} finally {
			loading = false;
		}
	});
	let timer: ReturnType<typeof setTimeout> | undefined;
	const trigger = () => {
		if (signal.aborted) return;
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			checkInputs(() => notifyObserver(reload));
		}, debounceMs);
	};

	function close() {
		controller.abort(new Error("Module watcher closed"));
	}
	signal.addEventListener(
		"abort",
		() => {
			clearTimeout(startupCheck);
			clearTimeout(timer);
			for (const { watcher } of watchers.values()) watcher.close();
			watchers.clear();
		},
		{ once: true },
	);
	try {
		await reload();
		signal.throwIfAborted();
		return { reload, close };
	} catch (error) {
		close();
		throw error;
	}
}
