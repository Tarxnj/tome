import { raceWithAbort } from "@tome/spine/platform";
import { notifyObserver } from "@tome/spine/observer";
import type { Extension, Registry } from "./agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

/** The outcome of attempting to apply an extension update. */
export type ExtensionReloadResult<T extends ToolRegistration = ToolRegistration> = {
	readonly version: number;
	readonly installed: readonly string[];
	readonly removed: readonly string[];
	readonly extensions: readonly Extension<T>[];
};

/** Supply a registry, a loader and callbacks for successful or failed reloads. */
export type ExtensionReloaderOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly registry: Registry<T>;
	/** Prevent new loads and publication of an unfinished load when the host shuts down. */
	readonly signal?: AbortSignal;
	readonly load: () => readonly Extension<T>[] | Promise<readonly Extension<T>[]>;
	readonly onReload?: (result: ExtensionReloadResult<T>) => void;
	readonly onError?: (error: unknown) => void;
};

/** Refresh a managed set of extensions and list the names under its control. */
export interface ExtensionReloader<T extends ToolRegistration = ToolRegistration> {
	reload(): Promise<ExtensionReloadResult<T>>;
	managed(): readonly string[];
}

export function isExtensionLike<T extends ToolRegistration>(value: unknown): value is Extension<T> {
	return (
		value !== null &&
		typeof value === "object" &&
		"name" in value &&
		typeof value.name === "string" &&
		value.name.trim() !== ""
	);
}

/**
 * Create an atomic, serialized hot reloader for a set of extensions managed in a Registry.
 * If loading or validation throws, the previous live extensions remain untouched.
 */
export function createExtensionReloader<T extends ToolRegistration = ToolRegistration>(
	options: ExtensionReloaderOptions<T>,
): ExtensionReloader<T> {
	const { signal } = options;
	let managed = new Map<string, Extension<T>>();
	let activeRun: Promise<ExtensionReloadResult<T>> | null = null;
	let queuedRun: Promise<ExtensionReloadResult<T>> | null = null;

	const runOnce = async (): Promise<ExtensionReloadResult<T>> => {
		signal?.throwIfAborted();
		try {
			const loaded = [...(await raceWithAbort(Promise.resolve(options.load()), signal))];
			const next = new Map<string, Extension<T>>();
			for (const ext of loaded) {
				if (!isExtensionLike<T>(ext)) {
					throw new TypeError("Loaded extension must be an object with a non-empty string name");
				}
				next.set(ext.name, ext);
			}

			const registrations: Extension<T>[] = [];
			let position: number | undefined;
			for (const ext of options.registry.snapshot().installed()) {
				if (managed.get(ext.name) === ext) {
					position ??= registrations.length;
					continue;
				}
				if (next.has(ext.name)) throw new Error(`Extension "${ext.name}" is already owned by another registration`);
				registrations.push(ext);
			}
			registrations.splice(position ?? registrations.length, 0, ...loaded);
			const removed = [...managed.keys()].filter((name) => !next.has(name));

			signal?.throwIfAborted();
			options.registry.reload(registrations, { replaceAll: true });
			managed = next;

			const result: ExtensionReloadResult<T> = {
				version: options.registry.version(),
				installed: [...managed.keys()],
				removed,
				extensions: loaded,
			};
			notifyObserver(() => options.onReload?.(result), options.onError);
			return result;
		} catch (error) {
			if (!signal?.aborted) notifyObserver(() => options.onError?.(error));
			throw error;
		}
	};

	const startRun = (): Promise<ExtensionReloadResult<T>> => {
		// Publish the running promise before user code can request another refresh.
		const current = Promise.resolve()
			.then(runOnce)
			.finally(() => {
				if (!queuedRun) activeRun = null;
			});
		activeRun = current;
		return current;
	};

	const reload = (): Promise<ExtensionReloadResult<T>> => {
		if (!activeRun) {
			return startRun();
		}
		if (!queuedRun) {
			queuedRun = activeRun
				.catch(() => undefined)
				.then(() => {
					queuedRun = null;
					return startRun();
				});
		}
		return queuedRun;
	};

	return {
		reload,
		managed: () => [...managed.keys()],
	};
}
