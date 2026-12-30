import { realpathSync, watch, type FSWatcher } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { notifyObserver } from "../state/observer.ts";

export interface FileWatchOptions {
	onChange(): void;
	onError(error: unknown): void;
	readonly maxPaths?: number;
	readonly maxDirectories?: number;
	readonly delayMs?: number;
}

export interface FileWatch extends Disposable {
	/** Capture before a read. Clearing or closing the view aborts this signal. */
	readonly signal: AbortSignal;
	track(path: string): void;
	/** Include all immediate children, even names created after the watch starts. */
	trackDirectory(path: string): void;
	clear(): void;
	close(): void;
}

interface Folder {
	readonly names: Set<string | null>;
	watcher?: FSWatcher;
}

/** Invalidate a view when one of its files or an ancestor directory changes. Call clear before tracking a new view. */
export function watchFiles(root: string, options: FileWatchOptions): FileWatch {
	const { maxPaths = 1000, maxDirectories = 100, delayMs = 120 } = options;
	if (
		![maxPaths, maxDirectories].every((n) => Number.isSafeInteger(n) && n > 0) ||
		!Number.isSafeInteger(delayMs) ||
		delayMs < 0 ||
		delayMs > 2_147_483_647
	)
		throw new RangeError("Invalid file watch limits.");
	const base = realpathSync.native(root);
	const folders = new Map<string, Folder>();
	const missing = new Map<string, Folder>();
	const initialRetryMs = 200;
	let retryMs = initialRetryMs;
	let retry: ReturnType<typeof setTimeout> | undefined;
	let count = 0;
	let view = new AbortController();
	let full = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const report = (error: unknown) => notifyObserver(() => options.onError(error));

	function reset(folder: Folder) {
		folder.watcher?.close();
		delete folder.watcher;
	}
	function invalidate(directory: string, name: string | null, moved: boolean) {
		const path = name ? resolve(directory, name) : directory;
		// A sibling write can also report a metadata change on its parent. The child watch filters filenames.
		if (name && !moved && folders.get(path)?.watcher) return;
		if (moved) {
			// File system watches can stay attached to an old inode after a build replaces a folder.
			for (const [dir, folder] of folders) if (dir === path || dir.startsWith(path + sep)) reset(folder);
		}
		const { signal } = view;
		timer ??= setTimeout(() => {
			for (const [dir, folder] of folders) {
				if (!folder.watcher) attach(dir, folder);
				if (signal.aborted) return;
			}
			timer = undefined;
			notifyObserver(() => options.onChange(), report);
		}, delayMs);
	}
	function stopRetry() {
		clearTimeout(retry);
		retry = undefined;
		retryMs = initialRetryMs;
	}
	function retryMissing() {
		retry = undefined;
		retryMs = Math.min(5000, retryMs * 2);
		const { signal } = view;
		for (const [dir, folder] of [...missing]) {
			attach(dir, folder);
			if (signal.aborted) return;
		}
	}
	function attach(dir: string, folder: Folder) {
		const waiting = missing.delete(dir);
		try {
			if (realpathSync.native(dir) !== dir) throw new Error("A watched folder must have a canonical path.");
			const handle = watch(dir, { persistent: false }, (event, name) => {
				if (folder.watcher !== handle || (name && !folder.names.has(null) && !folder.names.has(name))) return;
				invalidate(dir, name, event === "rename");
			});
			folder.watcher = handle;
			handle.on("error", (error) => {
				if (folder.watcher !== handle) return;
				reset(folder);
				report(error);
			});
		} catch (error) {
			// A new folder can appear before its parent's native watch starts delivering events.
			if (dir !== base && error instanceof Error && "code" in error && error.code === "ENOENT") {
				if (!waiting && retryMs > initialRetryMs) stopRetry();
				missing.set(dir, folder);
				retry ??= setTimeout(retryMissing, retryMs).unref();
				return;
			}
			if (waiting && !missing.size) stopRetry();
			report(error);
			return;
		}
		if (waiting) {
			if (!missing.size) stopRetry();
			invalidate(dir, null, false);
		}
	}
	function track(path: string, directory = false) {
		const { signal } = view;
		signal.throwIfAborted();
		const file = resolve(base, path);
		const local = relative(base, file);
		if ((!local && !directory) || local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local))
			throw new Error("Choose a file in the watched folder.");
		let dir = base;
		const segments: (string | null)[] = local ? local.split(sep) : [];
		if (directory) segments.push(null);
		for (const name of segments) {
			const existing = folders.get(dir);
			if ((!existing && folders.size >= maxDirectories) || (count >= maxPaths && !existing?.names.has(name))) {
				if (!full) {
					full = true;
					report(new RangeError("File watch capacity reached."));
				}
				return;
			}
			const folder: Folder = existing ?? { names: new Set() };
			if (!existing) folders.set(dir, folder);
			if (!folder.names.has(name)) {
				folder.names.add(name);
				count++;
			}
			if (!folder.watcher) attach(dir, folder);
			if (signal.aborted) return;
			if (name !== null) dir = resolve(dir, name);
		}
	}
	function unwatch() {
		for (const folder of folders.values()) reset(folder);
		folders.clear();
		missing.clear();
		stopRetry();
		count = 0;
		full = false;
		clearTimeout(timer);
		timer = undefined;
	}
	function clear() {
		if (view.signal.aborted) return;
		unwatch();
		const previous = view;
		view = new AbortController();
		previous.abort(new Error("File watch was cleared."));
	}
	function close() {
		unwatch();
		view.abort(new Error("File watch is closed."));
	}
	return {
		get signal() {
			return view.signal;
		},
		track,
		trackDirectory: (path) => track(path, true),
		clear,
		close,
		[Symbol.dispose]: close,
	};
}
