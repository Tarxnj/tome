import { notifyObserver } from "@tome/core/watch";
import { INSTRUCTIONS_KEY } from "../agents/resolve-agent.ts";
import type { Extension, Registry, RegistryReloadOptions, RegistrySnapshot } from "./agent-extension.ts";
import type { PromptSection } from "./hooks.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

const SECTION_KEY_PATTERN = /^[a-z][a-z0-9_-]*$/;

function validateExtension<T extends ToolRegistration>(extension: Extension<T>): void {
	if (!extension.name || extension.name.trim() === "") {
		throw new TypeError("Extension name must be a non-empty string");
	}
	const tools = new Set<string>();
	for (const tool of extension.tools ?? []) {
		if (tools.has(tool.name)) {
			throw new Error(`Extension ${extension.name} has two tools named ${tool.name}`);
		}
		tools.add(tool.name);
	}
	const sections = new Set<string>();
	for (const { key, tag } of extension.sections ?? []) {
		if (!key.trim()) throw new TypeError("Section key must be non-empty");
		if (tag !== false && !SECTION_KEY_PATTERN.test(key)) {
			throw new TypeError(`Section key ${JSON.stringify(key)} must match ${SECTION_KEY_PATTERN}`);
		}
		if (key === INSTRUCTIONS_KEY) {
			throw new Error(`Section key ${key} is reserved for the agent's instructions`);
		}
		if (sections.has(key)) {
			throw new Error(`Extension ${extension.name} has two sections with key ${key}`);
		}
		sections.add(key);
	}
}

function buildSnapshot<T extends ToolRegistration>(extensions: readonly Extension<T>[]): RegistrySnapshot<T> {
	const list = Object.freeze([...extensions]);
	const byName = new Map<string, Extension<T>>();
	const tools: { readonly extension: Extension<T>; readonly tool: T }[] = [];
	const sections: { readonly extension: Extension<T>; readonly section: PromptSection<T> }[] = [];

	for (const extension of list) {
		byName.set(extension.name, extension);
		for (const tool of extension.tools ?? []) tools.push({ extension, tool });
		for (const sec of extension.sections ?? []) sections.push({ extension, section: sec });
	}
	Object.freeze(tools);
	Object.freeze(sections);

	return {
		installed: () => list,
		extension: (name: string) => byName.get(name),
		tools: () => tools,
		sections: () => sections,
	};
}

/** Create the registry that validates and publishes changes to the installed extensions. */
export function createRegistry<T extends ToolRegistration = ToolRegistration>(
	initial: readonly Extension<T>[] = [],
): Registry<T> {
	const names = new Set<string>();
	for (const ext of initial) {
		validateExtension(ext);
		if (names.has(ext.name)) throw new Error(`Duplicate extension name: ${ext.name}`);
		names.add(ext.name);
	}
	let current = buildSnapshot(initial);
	let generation = 0;
	const listeners = new Set<() => void>();

	const validators = new Set<(next: RegistrySnapshot<T>) => void>();
	const replace = (extensions: readonly Extension<T>[]) => {
		const next = buildSnapshot(extensions);
		for (const validate of validators) validate(next);
		current = next;
		generation++;
		for (const listener of [...listeners]) {
			notifyObserver(listener);
		}
	};

	const registry: Registry<T> = {
		install(extension: Extension<T>): Extension<T> {
			registry.reload([extension]);
			return extension;
		},
		uninstall(extensionOrName: Extension<T> | string): boolean {
			const extensions = [...current.installed()];
			const idx =
				typeof extensionOrName === "string"
					? extensions.findIndex((item) => item.name === extensionOrName)
					: extensions.indexOf(extensionOrName);
			if (idx === -1) return false;
			extensions.splice(idx, 1);
			replace(extensions);
			return true;
		},
		reload(nextExtensions: readonly Extension<T>[], options?: RegistryReloadOptions): readonly Extension<T>[] {
			const seen = new Set<string>();
			for (const ext of nextExtensions) {
				validateExtension(ext);
				if (seen.has(ext.name)) {
					throw new Error(`Duplicate extension name in reload batch: ${ext.name}`);
				}
				seen.add(ext.name);
			}
			const next = new Map(
				(options?.replaceAll ? [] : current.installed()).map((extension) => [extension.name, extension]),
			);
			for (const extension of nextExtensions) next.set(extension.name, extension);
			replace([...next.values()]);
			return [...nextExtensions];
		},
		snapshot(): RegistrySnapshot<T> {
			return current;
		},
		version(): number {
			return generation;
		},
		beforeChange(validate) {
			validators.add(validate);
			return () => {
				validators.delete(validate);
			};
		},
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
	return registry;
}
