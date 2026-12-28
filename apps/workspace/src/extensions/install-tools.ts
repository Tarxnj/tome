import { toolRegistration, type AgentExtension } from "./agent-extension.js";
import { AgentContextState } from "../agent-context.js";
import { approvalExtension } from "../../plugins/approvals/server/approval-extension.js";
import { builtins, managementTools, type Builtin, type SavedTool } from "@tome/shared";
import { confirmGoogleTool, type ApprovalHost } from "../../plugins/approvals/server/approval-gate.js";
import { savedToolsExtension, SAVED_TOOLS_EXTENSION } from "../../plugins/authoring/server/saved-tools.js";
import type { Extension, Registry, ToolRegistration } from "@tome/agent";
import { CODEMODE_TOOL_NAME } from "@tome/tools";
import type { McpManager } from "../../plugins/connections/server/mcp-connections.js";

type InstalledTools = {
	readonly builtins: Extension<ToolRegistration>[];
	readonly savedTools: SavedTool[];
	readonly pendingSavedTools: ReadonlySet<SavedTool>;
	readonly disabled: ReadonlySet<Builtin>;
	readonly mcp: McpManager;
	readonly approvals: ApprovalHost;
};
export function installTools(
	host: InstalledTools,
	extensions: readonly AgentExtension[],
	registry: Registry<ToolRegistration>,
	sources: McpManager["sources"],
	save?: () => void,
) {
	const suppliedCode = extensions.some((ext) => ext.name === "codemode");
	const active = host.builtins.filter((ext) => ext.name !== "codemode" || !suppliedCode);
	const registered = new Set<string>([
		...Object.values(builtins).flat(),
		...managementTools,
		...host.savedTools.map((t) => t.name),
		...Array.from(host.pendingSavedTools, (t) => t.name),
	]);
	if (suppliedCode && !host.disabled.has("codemode")) registered.delete(CODEMODE_TOOL_NAME);

	for (const extension of extensions) {
		if (
			extension.name === "tome-core" ||
			extension.name === "tome-approvals" ||
			extension.name === "tome-management" ||
			Object.keys(builtins).some((name) => extension.name === `tome-${name}`) ||
			extension.name === SAVED_TOOLS_EXTENSION ||
			extension.name.startsWith("tome-mcp-")
		)
			throw new Error(`Reserved tome extension name: ${extension.name}`);
		for (const tool of extension.tools ?? []) {
			if (
				typeof tool.name !== "string" ||
				!tool.name.trim() ||
				typeof tool.description !== "string" ||
				!tool.parameters ||
				typeof tool.parameters !== "object" ||
				typeof tool.execute !== "function" ||
				(tool.cancel !== undefined && typeof tool.cancel !== "function")
			)
				throw new Error(`Invalid tool in extension ${extension.name}.`);
			if (registered.has(tool.name) || tool.name.startsWith("mcp__"))
				throw new Error(`Duplicate or reserved tome tool: ${tool.name}`);
			registered.add(tool.name);
		}
	}
	const saved = savedToolsExtension(host.savedTools, async (api) => (await api.readState(AgentContextState)).agentId);
	const apps = host.disabled.has("connections")
		? []
		: host.mcp.buildExtensions(
				(api, tool, args, form) => confirmGoogleTool(host.approvals, api, tool, args, form),
				sources,
			);
	const installed = [
		...active,
		...extensions,
		...(host.disabled.has("tools") ? [] : [saved]),
		...apps,
		approvalExtension(host.approvals, extensions),
	];
	const next = installed.map((extension) =>
		extension.tools?.length
			? {
					...extension,
					tools: extension.tools.map(
						(tool): ToolRegistration => ({
							...toolRegistration(tool),
							executionMode:
								host.builtins.includes(extension) && ["ls", "read", "grep", "find"].includes(tool.name)
									? "parallel"
									: "sequential",
						}),
					),
				}
			: extension,
	);
	// Persist only after job validation succeeds and before the new tools are visible.
	const detach = save && registry.beforeChange?.(save);
	if (save && !detach) throw new Error("Extension registry does not support live updates.");
	try {
		registry.reload(next, { replaceAll: true });
	} finally {
		detach?.();
	}
}
