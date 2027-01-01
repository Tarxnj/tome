import { basename, relative, isAbsolute, sep } from "node:path";
import type { ApprovalRule, ToolPolicyMode } from "@tome/shared";
import type { WorkspacePolicy } from "../../workspace/server/managed-policy.js";
import { EXACT_SCOPE_BASH_BINS } from "../command-scope.js";
import { hasShellMetacharacters, sha256Hex } from "../../../src/security.js";

export function approvalDigest(machine: string | null | undefined, root: string, args: unknown) {
	return sha256Hex(JSON.stringify(machine ? [machine, root, args] : args));
}
export function machineScope(machine: string, tool: string, digest: string) {
	return `remote:${machine}:${tool}:sha256:${digest}`;
}

const files = new Set(["read", "write", "edit", "grep", "find", "ls", "send_file"]);
export function fileApprovalField(name: string, args: Record<string, unknown>) {
	if (!files.has(name)) return;
	return typeof args.file_path === "string" && typeof args.path !== "string" ? "file_path" : "path";
}

export const BROWSER_INPUT_TOOLS = new Set(["computer_click", "computer_type", "computer_key", "computer_scroll"]);

export function approvalScope(
	toolName: string,
	args: Record<string, unknown>,
	workspaceDir: string,
	currentBrowserUrl?: string | null,
): string {
	if (toolName === "spawn_subagent" && args.machine)
		return `spawn_subagent:sha256:${sha256Hex(JSON.stringify([workspaceDir, args]))}`;
	if (
		[
			"terminal",
			"powershell",
			"remote_command",
			"message_subagent",
			"preview_app",
			"classify",
			"generate_image",
			"create_document",
			"edit_document",
			"create_board",
			"edit_board",
			"widget_action",
			"manage_plugin",
			"manage_archive",
			"git_review",
		].includes(toolName)
	)
		return `${toolName}:sha256:${sha256Hex(JSON.stringify([workspaceDir, args]))}`;
	if (toolName === "codemode" && typeof args.code === "string") return `codemode:sha256:${sha256Hex(args.code)}`;
	if (toolName === "save_skill" && typeof args.slug === "string") return args.slug.trim();
	if (toolName === "save_tool" && typeof args.name === "string") return args.name.trim();
	if (toolName === "bash" && typeof args.command === "string") {
		const trimmed = args.command.trim();
		const firstToken = trimmed.split(/\s+/)[0] || "bash";
		const binName = basename(firstToken).toLowerCase();
		if (hasShellMetacharacters(trimmed) || firstToken.includes("/") || EXACT_SCOPE_BASH_BINS.has(binName)) {
			return `bash:sha256:${sha256Hex(trimmed)}`;
		}
		return binName;
	}
	if ((toolName === "web_fetch" || toolName === "computer_navigate") && typeof args.url === "string") {
		try {
			return new URL(args.url).hostname.toLowerCase();
		} catch {
			return args.url.slice(0, 80);
		}
	}
	if (BROWSER_INPUT_TOOLS.has(toolName)) {
		return (currentBrowserUrl && URL.parse(currentBrowserUrl)?.hostname.toLowerCase()) || "browser";
	}
	if (toolName === "write" || toolName === "edit" || toolName === "send_file") {
		const rawPath =
			typeof args.path === "string" ? args.path : typeof args.file_path === "string" ? args.file_path : "";
		if (rawPath) {
			if (!isAbsolute(rawPath)) return rawPath;
			const rel = relative(workspaceDir, rawPath);
			return rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : rawPath;
		}
	}
	if (toolName.startsWith("mcp__")) {
		const parts = toolName.split("__");
		return parts.slice(0, 2).join("__");
	}
	if (toolName === "a2a_call_agent" && typeof args.peer === "string") {
		return args.peer.trim().toLowerCase() || "*";
	}
	if (toolName === "delegate_to_agent" && typeof args.agent === "string") {
		return args.agent.trim().toLowerCase() || "*";
	}
	if (toolName === "spawn_subagent" && typeof args.role === "string") {
		return args.role.trim().toLowerCase().slice(0, 60) || "subagent";
	}
	return "*";
}

export function matchesApprovalRule(
	rule: Pick<ApprovalRule, "agentId" | "toolName" | "scopePattern" | "decision" | "scopeMatch" | "legacyMcp">,
	agentId: string,
	tool: string,
	scope: string,
	previousName?: string,
): boolean {
	const target = rule.legacyMcp ? previousName : tool;
	if ((rule.agentId !== "*" && rule.agentId !== agentId) || (rule.toolName !== "*" && rule.toolName !== target))
		return false;
	// Remote scopes include the registered name. Keep the machine and argument digest unchanged.
	const comparedScope =
		rule.legacyMcp && previousName && scope.startsWith("remote:")
			? scope.replace(`:${tool}:sha256:`, `:${previousName}:sha256:`)
			: scope;
	if (rule.scopePattern === comparedScope) return true;
	if (
		tool === "a2a_call_agent" &&
		rule.decision === "allow" &&
		rule.scopePattern !== "*" &&
		!rule.scopePattern.startsWith("a2a-")
	)
		return false;
	if (
		rule.scopeMatch === "exact" ||
		(rule.decision === "allow" &&
			/^(?:remote:|(?:bash|powershell|codemode|terminal|preview_app|remote_command|message_subagent|spawn_subagent|generate_image|classify|create_document|edit_document|create_board|edit_board|widget_action|manage_plugin|manage_archive|git_review):sha256:)/.test(
				scope,
			))
	)
		return false;
	return rule.scopePattern.endsWith("*") && comparedScope.startsWith(rule.scopePattern.slice(0, -1));
}

export const READ_ONLY_TOOLS = new Set([
	"search_history",
	"lookup_docs",
	"inspect_tome",
	"list_models",
	"read_document",
	"read_board",
	"load_skill",
	"read",
	"grep",
	"find",
	"ls",
	"computer_read",
	"computer_snapshot",
	"computer_screenshot",
	"list_agents",
	"check_subagent",
	"propose_appearance",
]);

export function requiresManagedConfirmation(policy: WorkspacePolicy, tool: string) {
	return !READ_ONLY_TOOLS.has(tool) && policy.document.scopes.workspace?.locks?.askFirst === true;
}

export function approvalReason(
	tool: string,
	options: {
		agentMode: ToolPolicyMode | undefined;
		chatMode: ToolPolicyMode | null | undefined;
		askFirst: boolean;
		remote: boolean;
		sandboxed: boolean;
		readOnlyChild: boolean;
		broaderDelegation: boolean;
	},
): string | undefined {
	const { chatMode } = options;
	if (chatMode === "auto_approve") return;
	if (tool === "generate_image" || tool === "classify")
		return "This sends the supplied input to a separate model. The provider may charge for this call.";
	if (tool === "edit_board") return "This changes a shared drawing. People with access will see the update.";
	if (tool === "edit_document") return "This changes a live document. People with access will see the update.";
	if (tool === "a2a_call_agent") return "Calling an external A2A agent requires confirmation";
	if (tool.startsWith("mcp__")) return "External app action requires confirmation";
	const policy = chatMode ?? options.agentMode ?? "ask_destructive";
	if (policy === "ask_always") return "Agent is set to ask before every tool";
	if (policy === "auto_approve") return;
	if (READ_ONLY_TOOLS.has(tool) || options.sandboxed) return;
	if (tool === "spawn_subagent" && options.readOnlyChild) return;
	if (tool === "delegate_to_agent")
		return options.broaderDelegation ? "Target agent has broader permissions than this agent" : undefined;
	if (options.remote) return "Remote actions require confirmation";
	if (tool === "save_tool" || tool === "save_skill") return "Saving a reusable tool or skill requires confirmation";
	if (chatMode === "ask_destructive" || options.askFirst) return "Ask before acting is enabled";
	return;
}
