import { ListenerSet, notifyObserver } from "@tome/spine/observer";
import { INSTRUCTIONS_KEY } from "../agents/resolve-agent.ts";
import type { Extension, Registry, RegistryReloadOptions, RegistrySnapshot } from "./agent-extension.ts";
import type { AgentHooks, PromptSection } from "./hooks.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

const SECTION_KEY_PATTERN = /^[a-z][a-z0-9_-]*$/;

const HOOK_NAMES: readonly (keyof AgentHooks)[] = [
	"selectModel",
	"selectTools",
	"beforeRequest",
	"beforeProviderRequest",
	"afterResponse",
	"beforeTool",
	"afterTool",
	"afterTools",
	"onYield",
	"afterRun",
	"beforeCompact",
];

function validateExtension<T extends ToolRegistration>(extension: Extension<T>): void {
	if (typeof extension.name !== "string" || !extension.name.trim()) {
		throw new TypeError("Extension name must be a non-empty string");
	}
	const tools = new Set<string>();
	for (const tool of extension.tools ?? []) {
		if (
			typeof tool.name !== "string" ||
			!tool.name.trim() ||
			typeof tool.execute !== "function" ||
			(tool.cancel !== undefined && typeof tool.cancel !== "function")
		)
			throw new TypeError(`Invalid tool registration in extension ${extension.name}`);
		if (tools.has(tool.name)) {
			throw new Error(`Extension ${extension.name} has two tools named ${tool.name}`);
		}
		tools.add(tool.name);
	}
	const sections = new Set<string>();
	for (const { key, tag, render } of extension.sections ?? []) {
		if (typeof render !== "function") throw new TypeError(`Invalid section renderer in extension ${extension.name}`);
		if (typeof key !== "string" || !key.trim()) throw new TypeError("Section key must be non-empty");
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
	for (const wrapper of extension.wraps ?? []) {
		const target = wrapper.kind === "tool" ? wrapper.tool : wrapper.kind === "section" ? wrapper.section : undefined;
		if (typeof target !== "string" || !target.trim() || typeof wrapper.wrap !== "function")
			throw new TypeError(`Invalid wrapper in extension ${extension.name}`);
	}
	if (extension.hooks) {
		for (const name of HOOK_NAMES) {
			const hook = extension.hooks[name];
			if (hook !== undefined && typeof hook !== "function")
				throw new TypeError(`Invalid hook ${name} in extension ${extension.name}`);
		}
	}
}

function validateBatch<T extends ToolRegistration>(extensions: readonly Extension<T>[]) {
	const names = new Set<string>();
	for (const extension of extensions) {
		validateExtension(extension);
		if (names.has(extension.name)) throw new Error(`Duplicate extension name: ${extension.name}`);
		names.add(extension.name);
	}
}

function buildSnapshot<T extends ToolRegistration>(
	extensions: readonly Extension<T>[],
	base?: RegistrySnapshot<T>,
): RegistrySnapshot<T> {
	const byName = new Map(base?.installed().map((extension) => [extension.name, extension]));
	for (const extension of extensions) byName.set(extension.name, extension);
	const list = Object.freeze([...byName.values()]);
	const tools: { readonly extension: Extension<T>; readonly tool: T }[] = [];
	const sections: { readonly extension: Extension<T>; readonly section: PromptSection<T> }[] = [];

	for (const extension of list) {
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
	validateBatch(initial);
	let current = buildSnapshot(initial);
	let generation = 0;
	const listeners = new ListenerSet();

	const validators = new ListenerSet<[RegistrySnapshot<T>]>();
	let validating = false;
	const replace = (extensions: readonly Extension<T>[], base?: RegistrySnapshot<T>) => {
		if (validating) throw new Error("Cannot change extensions while validating an update.");
		const next = buildSnapshot(extensions, base);
		validating = true;
		try {
			for (const validate of validators.snapshot()) {
				const result: unknown = validate(next);
				if (result && typeof result === "object" && "then" in result && typeof result.then === "function") {
					void Promise.resolve(result).catch(() => {});
					throw new TypeError("Extension validation must be synchronous.");
				}
			}
		} finally {
			validating = false;
		}
		current = next;
		generation++;
		for (const listener of listeners.snapshot()) {
			notifyObserver(listener);
		}
	};

	const registry: Registry<T> = {
		install(extension: Extension<T>): Extension<T> {
			registry.reload([extension]);
			return extension;
		},
		uninstall(extensionOrName: Extension<T> | string): boolean {
			const target = typeof extensionOrName === "string" ? current.extension(extensionOrName) : extensionOrName;
			if (!target || !current.installed().includes(target)) return false;
			replace(current.installed().filter((item) => item !== target));
			return true;
		},
		reload(nextExtensions: readonly Extension<T>[], options?: RegistryReloadOptions): readonly Extension<T>[] {
			validateBatch(nextExtensions);
			replace(nextExtensions, options?.replaceAll ? undefined : current);
			return [...nextExtensions];
		},
		snapshot(): RegistrySnapshot<T> {
			return current;
		},
		version(): number {
			return generation;
		},
		beforeChange(validate) {
			return validators.subscribe(validate);
		},
		subscribe(listener: () => void): () => void {
			return listeners.subscribe(listener);
		},
	};
	return registry;
}
