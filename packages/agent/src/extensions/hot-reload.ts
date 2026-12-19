import { notifyObserver } from "@tome/core/watch";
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
	let managed = new Map<string, Extension<T>>();
	let activeRun: Promise<ExtensionReloadResult<T>> | null = null;
	let queuedRun: Promise<ExtensionReloadResult<T>> | null = null;
	let hasQueued = false;

	const runOnce = async (): Promise<ExtensionReloadResult<T>> => {
		try {
			const loaded = [...(await options.load())];
			const nextNames = new Set<string>();
			for (const ext of loaded) {
				if (!isExtensionLike<T>(ext)) {
					throw new TypeError("Loaded extension must be an object with a non-empty string name");
				}
				nextNames.add(ext.name);
			}

			const currentInstalled = options.registry.snapshot().installed();
			const preserved = currentInstalled.filter((ext) => managed.get(ext.name) !== ext);
			for (const ext of preserved) {
				if (nextNames.has(ext.name))
					throw new Error(`Extension "${ext.name}" is already owned by another registration`);
			}
			const removed = [...managed.keys()].filter((name) => !nextNames.has(name));

			options.registry.reload([...preserved, ...loaded], { replaceAll: true });
			managed = new Map(loaded.map((ext) => [ext.name, ext]));

			const result: ExtensionReloadResult<T> = {
				version: options.registry.version(),
				installed: loaded.map((ext) => ext.name),
				removed,
				extensions: loaded,
			};
			notifyObserver(() => options.onReload?.(result), options.onError);
			return result;
		} catch (error) {
			notifyObserver(() => options.onError?.(error));
			throw error;
		}
	};

	const startRun = (): Promise<ExtensionReloadResult<T>> => {
		const current = runOnce().finally(() => {
			if (activeRun === current && !hasQueued) {
				activeRun = null;
			}
		});
		activeRun = current;
		return current;
	};

	const reload = (): Promise<ExtensionReloadResult<T>> => {
		if (!activeRun) {
			return startRun();
		}
		if (!queuedRun) {
			hasQueued = true;
			const waitFor = activeRun;
			const next = waitFor
				.catch(() => undefined)
				.then(() => {
					hasQueued = false;
					queuedRun = null;
					return startRun();
				});
			queuedRun = next;
		}
		return queuedRun;
	};

	return {
		reload,
		managed: () => [...managed.keys()],
	};
}
