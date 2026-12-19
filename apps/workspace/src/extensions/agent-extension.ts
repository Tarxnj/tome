import type { Extension } from "@tome/agent";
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
	readonly approvalPolicy?: ApprovalPolicy;
	readonly ui?: UiExtension;
	readonly toolView?: ToolView;
};

export function extensionViews(extensions: readonly AgentExtension[], standalone: readonly UiExtension[]) {
	const panels = [...standalone];
	const tools: ToolView[] = [];
	for (const { ui, toolView, tools: owned } of extensions) {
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
