import type { Extension } from "../extensions/agent-extension.ts";
import type { ToolNamespace } from "./tool-execution.ts";

/** Resolve namespace ownership in the same installation order as agent tools. */
export function toolNamespaces(extensions: readonly Extension[]) {
	const byTool = new Map<string, ToolNamespace>();
	const declared = new Map<string, ToolNamespace>();
	for (const extension of extensions) {
		for (const group of [
			extension.namespace,
			...(extension.namespaces ?? []),
			...(extension.tools ?? []).map((tool) => tool.namespace),
		]) {
			if (group && !declared.has(group.name)) declared.set(group.name, group);
		}
	}
	for (const extension of extensions) {
		for (const tool of extension.tools ?? []) {
			let namespace = tool.namespace ?? extension.namespace;
			for (
				let end = tool.name.lastIndexOf("__");
				!namespace && end > 0;
				end = tool.name.lastIndexOf("__", end - 1)
			) {
				namespace = declared.get(tool.name.slice(0, end));
			}
			if (namespace) byTool.set(tool.name, namespace);
			else byTool.delete(tool.name);
		}
	}
	return { byTool, declared };
}
