import type { Extension, Registry, RegistryReader } from "../extensions/agent-extension.ts";
import type { AgentBlueprint } from "../extensions/agent-definitions.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

export function isReloadableRegistry<T extends ToolRegistration>(
	registry: RegistryReader<T>,
): registry is RegistryReader<T> & Pick<Registry<T>, "reload"> {
	return "reload" in registry && typeof registry.reload === "function";
}

export function installAgentExtensions<T extends ToolRegistration>(
	registry: RegistryReader<T>,
	agents: readonly AgentBlueprint<T>[],
	validate?: (next: readonly Extension<T>[]) => void,
): void {
	const snapshot = registry.snapshot();
	const additions = new Map<string, Extension<T>>();
	for (const agent of agents) {
		for (const extension of agent.extensions) {
			if (snapshot.extension(extension.name) || additions.has(extension.name)) continue;
			additions.set(extension.name, extension);
		}
	}
	if (!additions.size) return;
	if (!isReloadableRegistry(registry)) {
		const names = [...additions.keys()].join(", ");
		throw new Error(`Missing extensions in the read-only registry: ${names}`);
	}
	const batch = [...additions.values()];
	validate?.([...snapshot.installed(), ...batch]);
	registry.reload(batch);
}
