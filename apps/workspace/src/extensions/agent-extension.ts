import type { Provider } from "@tome/ai";
import type { Extension, ToolRegistration } from "@tome/agent";
import { readToolViews, readUiExtensions, type ToolView, type UiExtension } from "@tome/shared";
import type { ApprovalPolicy } from "../../plugins/approvals/server/approval-extension.js";
import type { AppContext, AppHandlers } from "./app-registry.js";
import { sha256Hex } from "../security.js";

/** Host callbacks distributed with an agent module under one plugin version. */
export type ExtensionBundle = {
	readonly apiVersion: 1;
	readonly version: string;
	start?(context: AppContext): AppHandlers | Promise<AppHandlers>;
};

/** Agent contributions the workspace can render, including optional panels, tool views and approval policy. */
export type AgentExtension = Extension & {
	readonly bundle?: ExtensionBundle;
	/** Model providers under plugin.<name> or plugin.<name>.<suffix>, loaded on the host and in chat workers. */
	readonly providers?: readonly Provider[];
	/** Public Markdown offered through lookup_docs while the extension is available. */
	readonly documentation?: string;
	readonly approvalPolicy?: ApprovalPolicy;
	readonly ui?: UiExtension;
	readonly toolView?: ToolView;
};

// A spread drops prototype methods. Bind them before the host wraps a tool or compares it with a worker's copy.
export function toolRegistration(tool: ToolRegistration): ToolRegistration {
	if (Object.getPrototypeOf(tool) === Object.prototype) return tool;
	const {
		name,
		description,
		parameters,
		constrainedSampling,
		replay,
		namespace,
		executionMode,
		structuredOutputSchema,
		callers,
		deferred,
		outputLimits,
		execute,
		prepareArguments,
		subject,
		cancel,
	} = tool;
	return {
		name,
		description,
		parameters,
		...(constrainedSampling !== undefined && { constrainedSampling }),
		...(replay !== undefined && { replay }),
		...(namespace !== undefined && { namespace }),
		...(executionMode !== undefined && { executionMode }),
		...(structuredOutputSchema !== undefined && { structuredOutputSchema }),
		...(callers !== undefined && { callers }),
		...(deferred !== undefined && { deferred }),
		...(outputLimits !== undefined && { outputLimits }),
		execute: execute.bind(tool),
		...(prepareArguments && { prepareArguments: prepareArguments.bind(tool) }),
		...(subject && { subject: subject.bind(tool) }),
		...(cancel && { cancel: cancel.bind(tool) }),
	};
}

export function extensionViews(extensions: readonly AgentExtension[], standalone: readonly UiExtension[]) {
	const panels = [...standalone];
	const tools: ToolView[] = [];
	for (const { name, ui, toolView, tools: owned, documentation } of extensions) {
		if (
			documentation !== undefined &&
			(typeof documentation !== "string" ||
				!documentation.trim() ||
				documentation.length > 65536 ||
				!/^[\w.:-]{1,96}$/.test(name))
		)
			throw new Error("Plugin guides require a short identifier and up to 65,536 characters of Markdown.");
		if (ui !== undefined) panels.push(ui);
		if (toolView === undefined) continue;
		if (!owned?.some((tool) => tool.name === toolView?.tool)) {
			throw new Error("An extension can only display its own tool.");
		}
		tools.push(toolView);
	}
	const bundles = extensions.flatMap(({ name, bundle }) => (bundle ? [{ name, version: bundle.version }] : []));
	const snapshot = { ui: readUiExtensions(panels), tools: readToolViews(tools), bundles };
	return { ...snapshot, revision: sha256Hex(JSON.stringify(snapshot)) };
}
