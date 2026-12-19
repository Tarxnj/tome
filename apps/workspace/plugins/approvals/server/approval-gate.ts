import type { ApprovalPolicy } from "./approval-extension.js";
import { requireWork } from "../../execution/server/machine-work.js";
import { isRemote, remotePath } from "../../execution/server/remote-workspace.js";
import type { LiveRunBuffer } from "../../chat/server/live-reply.js";
import { approvalScope, matchesApprovalRule, approvalReason, READ_ONLY_TOOLS } from "./policy.js";
import type { BeforeToolDecision, HookApi, ToolExecutionApi, ToolHookCall, ToolPark } from "@tome/agent";
import type { JsonValue } from "@tome/core/json";
import {
	GOOGLE_CONFIRMATION_SCOPE,
	POLICY_CONFIRMATION_SCOPE,
	type ApprovalRequest,
	type Agent,
	type ChannelSummary,
	readToolName,
	toolDetailSummary,
} from "@tome/shared";
import type { ToolComputer } from "../../../src/workers/session-services.js";
import type { TomeDb } from "../../../src/storage/database.js";
import type { McpManager } from "../../connections/server/mcp-connections.js";
import type { GoogleCheckpoint } from "../../connections/server/google-tools.js";
import { assertWithinWorkspace, sha256Hex } from "../../../src/security.js";
import type { EventHub } from "../../../src/http/websocket-events.js";
import type { AgentContextValue } from "../../../src/agent-context.js";

export function notifyApproval(host: ApprovalHost, approval: ApprovalRequest) {
	const { channelId, id, toolCallId } = approval;
	const existing = host.activeRunsByChannel.get(channelId)?.toolCalls.get(toolCallId);
	if (existing) existing.status = "waiting_approval";
	const waiters = host.approvalWaitersByChannel.get(channelId);
	if (!waiters) return;
	host.approvalWaitersByChannel.delete(channelId);
	for (const notify of waiters) notify(id);
}

export const APPROVAL_SIGNAL = "workspace.approval";

const PATH_JAILED_TOOLS = new Set(["read", "write", "edit", "grep", "find", "ls", "send_file"]);

export type ApprovalHost = {
	readonly activeRunsByChannel: Map<string, LiveRunBuffer>;
	readonly approvalWaitersByChannel: Map<string, Array<(approvalId: string) => void>>;
	readonly computer: ToolComputer;
	readonly db: TomeDb;
	readonly events: EventHub;
	internalDataScope(): { dataDir: string; workspacesDir: string };
	readonly mcp: McpManager;
	resolveToolContext(api: ToolExecutionApi | HookApi): Promise<{
		ctx: AgentContextValue;
		agent: Agent | undefined;
		workspaceDir: string;
	}>;
	isSandboxed(name: string, agentId: string | undefined): boolean;
	readonly subagentByChildChannel: Map<string, string>;
	getChannelSummary(channelId: string): Promise<ChannelSummary | undefined>;
};
export async function evaluateBeforeTool(
	host: ApprovalHost,
	call: ToolHookCall,
	api: HookApi,
	review: ApprovalPolicy,
): Promise<BeforeToolDecision> {
	const { ctx, agent, workspaceDir } = await host.resolveToolContext(api);
	if (ctx.allowedTools && !ctx.allowedTools.includes(call.name))
		return { kind: "block", reason: "This tool is outside the assignment.", isError: true };
	const rawArgs = call.arguments ?? {};
	const destination =
		call.name === "remote_command" || call.name === "spawn_subagent" || call.name === "message_subagent";
	const machine =
		agent?.projectMachine || (destination && typeof rawArgs.machine === "string" ? rawArgs.machine : undefined);
	if (machine && agent) await requireWork(host.db, agent.id, machine);
	let effectiveArgs = rawArgs;
	let rewrittenArgs: Record<string, JsonValue> | undefined;

	if (PATH_JAILED_TOOLS.has(call.name)) {
		const hasFilePath = typeof rawArgs.file_path === "string" && typeof rawArgs.path !== "string";
		const pathArg =
			typeof rawArgs.path === "string"
				? rawArgs.path
				: typeof rawArgs.file_path === "string"
					? rawArgs.file_path
					: ".";
		try {
			const canonicalPath = isRemote(api.env)
				? await remotePath(api.env, pathArg)
				: assertWithinWorkspace(workspaceDir, pathArg, host.db.sensitiveInternalPaths(), host.internalDataScope());
			effectiveArgs = hasFilePath ? { ...rawArgs, file_path: canonicalPath } : { ...rawArgs, path: canonicalPath };
			rewrittenArgs = effectiveArgs as Record<string, JsonValue>;
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			const subject = toolDetailSummary(call.name, rawArgs) || call.name;
			await host.db.recordAudit({
				agentId: agent?.id ?? null,
				agentName: agent?.name ?? null,
				channelId: ctx.channelId || null,
				startedBy: ctx.startedBy,
				action: readToolName(call.name).label,
				toolName: call.name,
				subject,
				outcome: "refused",
				decision: reason,
			});
			return { kind: "block", reason, isError: true };
		}
	}

	const allowDecision: BeforeToolDecision = rewrittenArgs
		? { kind: "allow", arguments: rewrittenArgs }
		: { kind: "allow" };
	const subject = toolDetailSummary(call.name, effectiveArgs) || call.name;

	if (ctx.readOnly && !READ_ONLY_TOOLS.has(call.name)) {
		return {
			kind: "block",
			reason: `Tool "${call.name}" is disabled while this subagent is running in read-only mode.`,
			isError: true,
		};
	}

	let previousName: string | undefined;
	if (call.name.startsWith("mcp__")) {
		if (agent) previousName = host.mcp.allowedMcpTools(agent, await host.db.listMcpServersRaw()).get(call.name);
		if (!previousName) {
			return {
				kind: "block",
				reason: `App tool "${call.name}" is not enabled for ${agent?.name ?? "this agent"}.`,
				isError: true,
			};
		}
	} else if (agent && !agent.enabledTools.includes(call.name)) {
		return { kind: "block", reason: `Tool "${call.name}" is turned off for ${agent.name}.`, isError: true };
	}

	const currentBrowserUrl =
		call.name.startsWith("computer_") && ctx.agentId
			? (await host.computer.getStatus(ctx.agentId, workspaceDir)).currentUrl
			: null;
	const location = agent?.projectMachine;
	const argsHash = sha256Hex(JSON.stringify(location ? [location, workspaceDir, effectiveArgs] : effectiveArgs));
	const scope = location
		? `remote:${location}:${call.name}:sha256:${argsHash}`
		: approvalScope(call.name, effectiveArgs, workspaceDir, currentBrowserUrl);

	const onParent = call.parent?.runId === api.runId;
	const existing = onParent ? undefined : await host.db.getApprovalByRunCall(api.runId, call.id);
	if (existing) {
		if (existing.status === "deny" || existing.status === "cancelled")
			return { kind: "block", reason: "You declined this action.", isError: false };
		if (existing.toolName !== call.name || existing.argsHash !== argsHash)
			return { kind: "block", reason: "Tool arguments changed after approval was requested.", isError: true };
	}

	const rules = await host.db.listApprovalRules();
	const matches = (rule: (typeof rules)[number]) =>
		matchesApprovalRule(rule, ctx.agentId, call.name, scope, previousName);
	const rule =
		rules.find((r) => r.agentId === ctx.agentId && matches(r)) ?? rules.find((r) => r.agentId === "*" && matches(r));
	const policy = await review({
		tool: call.name,
		args: effectiveArgs,
		agentId: ctx.agentId,
		channelId: ctx.channelId,
		...(machine !== undefined && { machine }),
	});
	const reasonDenied =
		rule?.decision === "deny"
			? `Blocked by standing rule for ${call.name}.`
			: policy?.kind === "deny"
				? policy.reason
				: undefined;
	if (reasonDenied) {
		await host.db.recordAudit({
			agentId: agent?.id ?? null,
			agentName: agent?.name ?? null,
			channelId: ctx.channelId || null,
			startedBy: ctx.startedBy,
			action: readToolName(call.name).label,
			toolName: call.name,
			subject,
			outcome: "refused",
			decision: reasonDenied,
		});
		return { kind: "block", reason: reasonDenied, isError: false };
	}

	// A registry reload can wake a parked call. Only a stored decision can release it.
	if (existing) {
		if (existing.status === "pending") return waitForDecision(call.id);
		return allowDecision;
	}
	const ask = (reason: string, target = scope): Promise<BeforeToolDecision> | BeforeToolDecision => {
		if (onParent) return { kind: "sleep", sleep: { until: api.now() } };
		return parkForApproval(
			host,
			api.runId,
			ctx.channelId,
			agent,
			call,
			effectiveArgs,
			argsHash,
			target,
			machine ? `Machine ${machine}. ${reason}` : reason,
		);
	};
	if (policy?.kind === "ask") return ask(policy.reason, POLICY_CONFIRMATION_SCOPE);
	if (rule?.decision === "allow") return allowDecision;
	if (rule?.decision === "ask") return ask("Standing rule requires confirmation");

	if (ctx.channelId && agent) {
		const hasConv = await host.db.hasConversationAllowance(ctx.channelId, agent.id, call.name, scope);
		if (hasConv) return allowDecision;
	}

	const chatMode = ctx.channelId ? (await host.db.getChannel(ctx.channelId))?.approvalMode : null;
	let delegationNeedsApproval = false;
	if (call.name === "delegate_to_agent" && agent) {
		const needle = String(effectiveArgs.agent ?? "")
			.trim()
			.toLowerCase();
		const allAgents = await host.db.listAgents(false);
		const target = allAgents.find((b) => b.id.toLowerCase() === needle || b.name.toLowerCase() === needle);
		if (target) {
			const parentToolSet = new Set(agent.enabledTools);
			const hasExtraTools = target.enabledTools.some((t) => !parentToolSet.has(t));
			if (target.toolPolicy === "auto_approve" || hasExtraTools) {
				delegationNeedsApproval = true;
			}
		}
	}

	const reason = approvalReason(call.name, {
		chatMode,
		agentMode: agent?.toolPolicy,
		askFirst: (await host.db.getSettings()).askFirst,
		remote: ctx.startedBy === "a2a" || Boolean(machine),
		sandboxed: host.isSandboxed(call.name, ctx.agentId),
		readOnlyChild: effectiveArgs.readOnly === true && !effectiveArgs.machine,
		broaderDelegation: delegationNeedsApproval,
	});
	return reason ? ask(reason) : allowDecision;
}
export async function confirmGoogleTool(
	host: ApprovalHost,
	api: ToolExecutionApi,
	name: string,
	args: Record<string, unknown>,
	form: GoogleCheckpoint,
): Promise<boolean | Extract<ToolPark<GoogleCheckpoint>, { kind: "sleep" }>> {
	const { agent, ctx } = await host.resolveToolContext(api);
	const current = agent && host.mcp.allowedMcpTools(agent, await host.db.listMcpServersRaw());
	if (!ctx.channelId || !current?.has(name))
		throw new Error("This agent no longer has access to the Google connection.");
	const id = `${api.callId}:google:${sha256Hex(form.requestState)}`;
	const previous = await host.db.getApprovalByRunCall(api.runId, id);
	if (previous && previous.status !== "pending") return previous.status === "allow_once";
	const wait = await parkForApproval(
		host,
		api.runId,
		ctx.channelId,
		agent,
		{ id, name },
		args,
		sha256Hex(JSON.stringify(args)),
		GOOGLE_CONFIRMATION_SCOPE,
		form.prompt,
	);
	return { kind: "sleep", ...wait.sleep, checkpoint: form };
}
async function parkForApproval(
	host: ApprovalHost,
	runId: string,
	channelId: string,
	agent: Agent | undefined,
	call: Pick<ToolHookCall, "id" | "name">,
	args: Record<string, unknown>,
	argsHash: string,
	scope: string,
	reason: string,
): Promise<Extract<BeforeToolDecision, { kind: "sleep" }>> {
	const { approval, inserted } = await host.db.upsertPendingApproval({
		runId,
		channelId,
		agentId: agent?.id ?? "agent-tome",
		toolCallId: call.id,
		toolName: call.name,
		args,
		argsHash,
		scope,
		reason,
	});
	const fresh = await host.db.getApproval(approval.id);
	if (fresh && fresh.status === "pending") {
		notifyApproval(host, fresh);
		if (inserted) {
			host.events.emit({ type: "approval.pending", approval: fresh });
			const subId = host.subagentByChildChannel.get(channelId);
			if (subId) {
				const updatedSub = await host.db.updateSubagent(subId, { status: "waiting_approval" });
				if (updatedSub) host.events.emit({ type: "subagent.updated", subagent: updatedSub });
			}
			const ch = await host.getChannelSummary(channelId);
			if (ch) host.events.emit({ type: "channel.updated", channel: ch });
		}
	}
	return waitForDecision(call.id);
}

function waitForDecision(key: string): Extract<BeforeToolDecision, { kind: "sleep" }> {
	return { kind: "sleep", sleep: { signals: [{ signal: APPROVAL_SIGNAL, key }] } };
}
