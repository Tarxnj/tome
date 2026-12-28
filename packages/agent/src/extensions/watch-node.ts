import { loadModule, watchModules } from "@tome/spine/plugins/node";
import type { Extension, Registry } from "./agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import {
	extensionSelection,
	type ExtensionReloader,
	type ExtensionReloadResult,
	isExtensionLike,
} from "./hot-reload.ts";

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
	return loadModule(filePath, readExports<T>, options);
}

async function readExports<T extends ToolRegistration>(
	filePath: string,
	mod: Readonly<Record<string, unknown>>,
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
	const selection = extensionSelection(options);
	const { paths, debounceMs, onError } = options;
	const watcher = await watchModules({
		paths,
		read: readExports<T>,
		apply: (items, signal) => selection.apply(items.flat(), signal),
		...(debounceMs === undefined ? {} : { debounceMs }),
		...(onError ? { onError } : {}),
	});
	return { ...watcher, managed: selection.managed };
}
