import { chatPackage } from "../../extension-manager/server/chat-package.js";
import { accessibleApp, reviewAppSuggestion } from "../../connections/server/app-access.js";
import type { ApprovalPolicy } from "./approval-extension.js";
import { requireWork } from "../../execution/server/machine-work.js";
import { isRemote, remotePath } from "../../execution/server/remote-workspace.js";
import type { LiveRunBuffer } from "../../chat/server/live-reply.js";
import {
	approvalDigest,
	machineScope,
	fileApprovalField,
	approvalScope,
	matchesApprovalRule,
	approvalReason,
	requiresManagedConfirmation,
	BROWSER_INPUT_TOOLS,
	READ_ONLY_TOOLS,
} from "./policy.js";
import {
	AssistantEntry,
	type BeforeToolDecision,
	type HookApi,
	type ToolExecutionApi,
	type ToolHookCall,
	type ToolPark,
} from "@tome/agent";
import {
	isManagementTool,
	PluginRequestSchema,
	readSchema,
	APP_SIGN_IN_SCOPE,
	GOOGLE_CONFIRMATION_SCOPE,
	POLICY_CONFIRMATION_SCOPE,
	type ApprovalRequest,
	type A2aPeerConfig,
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
import type { ResolvedToolContext } from "../../../src/agent-context.js";
import { delegationTarget } from "../../agents/server/profile.js";
import { peerAliases, resolvePeer } from "../../a2a/server/peer-target.js";

export function notifyApproval(host: ApprovalHost, approval: ApprovalRequest) {
	const { channelId, id, toolCallId } = approval;
	const existing = host.activeRunsByChannel.get(channelId)?.toolCalls.get(toolCallId);
	if (existing) existing.status = "waiting_approval";
	const waiters = host.approvalWaitersByChannel.get(channelId);
	if (!waiters) return;
	host.approvalWaitersByChannel.delete(channelId);
	for (const notify of waiters) notify(id);
}

export async function reportApproval(host: ApprovalHost, approval: ApprovalRequest) {
	host.events.emit({ type: approval.status === "pending" ? "approval.pending" : "approval.decided", approval });
	const subId = host.subagentByChildChannel.get(approval.channelId);
	if (subId) {
		const subagent = await host.db.getSubagent(subId);
		if (subagent) host.events.emit({ type: "subagent.updated", subagent });
	}
	const channel = await host.getChannelSummary(approval.channelId);
	if (channel) host.events.emit({ type: "channel.updated", channel });
}

export const APPROVAL_SIGNAL = "workspace.approval";

export type ApprovalHost = {
	readonly activeRunsByChannel: Map<string, LiveRunBuffer>;
	readonly approvalWaitersByChannel: Map<string, Array<(approvalId: string) => void>>;
	readonly computer: ToolComputer;
	readonly db: TomeDb;
	readonly events: EventHub;
	internalDataScope(): { dataDir: string; workspacesDir: string };
	readonly mcp: McpManager;
	resolveToolContext(api: ToolExecutionApi | HookApi): Promise<ResolvedToolContext>;
	isSandboxed(name: string, agentId: string | undefined): boolean;
	readonly subagentByChildChannel: Map<string, string>;
	getChannelSummary(channelId: string): Promise<ChannelSummary | undefined>;
};

// A tool batch runs against one saved response, even if sibling tools finish while a decision is pending.
async function approvalCall(db: TomeDb, api: HookApi | ToolExecutionApi, id: string) {
	const entry = await db.sqlite.get<{ id: number }>(
		"SELECT id FROM tome_entries WHERE conversation_id=? AND kind=? ORDER BY id DESC LIMIT 1",
		api.conversationId,
		AssistantEntry.kind,
	);
	if (!entry) throw new Error("The tool request has no saved response.");
	const responseId = entry.id;
	const resumed = api.wake?.kind === "signal" && api.wake.signal === APPROVAL_SIGNAL && api.wake.key === id;
	return { responseId, existing: await db.approvals.byRunCall(api.runId, id, responseId, resumed) };
}

export async function evaluateBeforeTool(
	host: ApprovalHost,
	call: ToolHookCall,
	api: HookApi,
	review: ApprovalPolicy,
): Promise<BeforeToolDecision> {
	const { ctx, agent, workspaceDir, localWorkspaceDir } = await host.resolveToolContext(api);
	if (ctx.allowedTools && !ctx.allowedTools.includes(call.name))
		return { kind: "block", reason: "This tool is outside the assignment.", isError: true };
	const rawArgs = call.arguments ?? {};
	const destination =
		call.name === "remote_command" || call.name === "spawn_subagent" || call.name === "message_subagent";
	const machine =
		agent?.projectMachine || (destination && typeof rawArgs.machine === "string" ? rawArgs.machine : undefined);
	if (machine && agent) await requireWork(host.db, agent.id, machine);
	let rewrittenArgs: ToolHookCall["arguments"] | undefined;

	const onParent = call.parent?.runId === api.runId;
	const approval = onParent ? undefined : await approvalCall(host.db, api, call.id);
	const existing = approval?.existing;
	const field = fileApprovalField(call.name, rawArgs);
	if (field) {
		// A resumed workflow may still supply an absolute path from the previous host.
		// Accept only its recorded arguments. The new path still goes through the workspace and approval checks below.
		const relocated =
			!machine &&
			!isRemote(api.env) &&
			existing?.toolName === call.name &&
			existing.originalHash &&
			existing.originalHash === sha256Hex(JSON.stringify(rawArgs));
		const path = relocated ? existing.args[field] : rawArgs[field];
		const pathArg = typeof path === "string" ? path : ".";
		try {
			const canonicalPath = isRemote(api.env)
				? await remotePath(api.env, pathArg)
				: assertWithinWorkspace(workspaceDir, pathArg, host.db.sensitiveInternalPaths(), host.internalDataScope());
			rewrittenArgs = { ...rawArgs, [field]: canonicalPath };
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

	let delegated: Agent | undefined;
	if (call.name === "delegate_to_agent" && typeof rawArgs.agent === "string") {
		delegated = delegationTarget(await host.db.listAgents(true), rawArgs.agent, "request");
		if (!delegated)
			return {
				kind: "block",
				reason: "Workspace not found or ambiguous. Use a workspace ID from list_agents.",
				isError: true,
			};
		rewrittenArgs = { ...rawArgs, agent: delegated.id };
	}
	let peer: A2aPeerConfig | undefined;
	if (call.name === "a2a_call_agent" && typeof rawArgs.peer === "string") {
		peer = resolvePeer(await host.db.listA2aPeersRaw(), rawArgs.peer);
		if (!peer)
			return {
				kind: "block",
				reason: "A2A peer not found or ambiguous. Use a peer ID from list_agents.",
				isError: true,
			};
		rewrittenArgs = { ...rawArgs, peer: peer.id };
	}
	if (ctx.readOnly && !READ_ONLY_TOOLS.has(call.name)) {
		return {
			kind: "block",
			reason: `Tool "${call.name}" is disabled while this subagent is running in read-only mode.`,
			isError: true,
		};
	}

	let plugin: ReturnType<typeof chatPackage> | undefined;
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
	} else if (isManagementTool(call.name)) {
		// The conversation grant is checked on the host at execution. It never belongs to a profile or nested task.
		if (!agent || call.parent || ctx.startedBy !== "user" || ctx.depth || machine || ctx.readOnly)
			return { kind: "block", reason: "Work on this device requires a direct owner request.", isError: true };
		if (call.name === "manage_plugin" && typeof rawArgs.plugin === "object") {
			try {
				plugin = chatPackage(readSchema(PluginRequestSchema, rawArgs), workspaceDir, host.db);
				rewrittenArgs = { action: "install", plugin };
			} catch (error) {
				return {
					kind: "block",
					reason: error instanceof Error ? error.message : "Choose a pinned package.",
					isError: true,
				};
			}
		}
	} else if (agent && !agent.enabledTools.includes(call.name)) {
		return { kind: "block", reason: `Tool "${call.name}" is turned off for ${agent.name}.`, isError: true };
	}

	const effectiveArgs = rewrittenArgs ?? rawArgs;
	const allowDecision: BeforeToolDecision = rewrittenArgs
		? { kind: "allow", arguments: rewrittenArgs }
		: { kind: "allow" };
	const subject = toolDetailSummary(call.name, effectiveArgs) || call.name;
	const currentBrowserUrl =
		call.name.startsWith("computer_") && ctx.agentId
			? (await host.computer.getStatus(ctx.agentId, localWorkspaceDir)).currentUrl
			: null;
	const location = agent?.projectMachine;
	const localScope = approvalScope(call.name, effectiveArgs, workspaceDir, currentBrowserUrl);
	const browserInput = BROWSER_INPUT_TOOLS.has(call.name);
	const hash = (args: unknown) => approvalDigest(location, workspaceDir, args);
	const argsHash = hash(browserInput ? [localScope, effectiveArgs] : effectiveArgs);
	const scope = location ? machineScope(location, call.name, argsHash) : localScope;

	// A nested call must stop its script on refusal. The direct chat path can display the decision itself.
	const refused = (reason: string) => ({ kind: "block" as const, reason, isError: !!call.parent });
	if (existing) {
		if (existing.status === "cancelled") return refused("This request was cancelled.");
		if (existing.status === "deny") return refused("You declined this action.");
		if (existing.toolName !== call.name || existing.argsHash !== argsHash)
			return {
				kind: "block",
				reason: "Tool arguments changed or the target moved after approval was requested.",
				isError: true,
			};
	}

	const rules = await host.db.approvals.listRules();
	// Old scopes may restrict access but cannot approve a new site or workspace.
	const previousScopes =
		location && (delegated || browserInput || peer)
			? [machineScope(location, call.name, hash(rawArgs))]
			: peer
				? peerAliases(peer)
				: delegated
					? [delegated.name.trim().toLowerCase()]
					: [];
	const matches = (rule: (typeof rules)[number]) =>
		matchesApprovalRule(rule, ctx.agentId, call.name, scope, previousName) ||
		(rule.decision !== "allow" &&
			previousScopes.some((prior) => matchesApprovalRule(rule, ctx.agentId, call.name, prior)));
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
		return refused(reasonDenied);
	}

	// A registry reload can wake a parked call. Only a stored decision can release it.
	if (existing) {
		if (existing.status === "pending") return waitForDecision(existing.callKey);
		return allowDecision;
	}
	const ask = (
		reason: string,
		target = scope,
		args = effectiveArgs,
	): Promise<BeforeToolDecision> | BeforeToolDecision => {
		if (!approval) return { kind: "sleep", sleep: { until: api.now() } };
		if (delegated) reason = `${reason} · ${delegated.name}`;
		if (peer) reason = `${reason} · ${peer.name}`;
		return parkForApproval(
			host,
			api.runId,
			ctx.channelId,
			agent,
			{ id: call.id, name: call.name, responseId: approval.responseId },
			args,
			argsHash,
			target,
			machine ? `Machine ${machine}. ${reason}` : reason,
		);
	};
	if (call.name === "app_access" && effectiveArgs.suggest !== undefined) {
		if (!agent || ctx.startedBy !== "user" || !ctx.channelId)
			return refused("Suggest an app directly in a private owner chat.");
		if (effectiveArgs.appId !== undefined) return refused("Use a saved app ID or suggest a new app.");
		const why = typeof effectiveArgs.reason === "string" ? effectiveArgs.reason.trim() : "";
		if (!why) return refused("Explain why the app is needed.");
		const suggestion = await reviewAppSuggestion(host.db, agent, ctx.channelId, effectiveArgs.suggest);
		if (suggestion.problem) return refused(suggestion.problem);
		return ask(why, APP_SIGN_IN_SCOPE, { ...suggestion, reason: why });
	}
	if (call.name === "app_access" && typeof effectiveArgs.appId === "string") {
		const app =
			agent &&
			ctx.startedBy === "user" &&
			(await accessibleApp(host.db, agent.id, ctx.channelId, effectiveArgs.appId));
		if (!app) return refused("Choose an app assigned to this private chat.");
		if (!host.mcp.connectedAppIds.has(app.id)) {
			const why = typeof effectiveArgs.reason === "string" ? effectiveArgs.reason.trim() : "";
			if (!why) return refused("Explain why the app is needed.");
			return ask(why, APP_SIGN_IN_SCOPE);
		}
	}
	if (plugin) {
		const origin =
			plugin.kind === "git" ? `${plugin.repository} at ${plugin.commit}` : `${plugin.name}@${plugin.version}`;
		return ask(
			`Install and run ${origin.replace(/\p{C}/gu, " ")}${plugin.plugin ? ` (${plugin.plugin})` : ""} and its required plugins on this computer?`,
			POLICY_CONFIRMATION_SCOPE,
		);
	}
	if (call.name === "manage_archive" && effectiveArgs.action === "remove") {
		const title = effectiveArgs.title;
		if (typeof title !== "string" || !title.trim() || title.length > 320)
			return refused("Include the title from the archive.");
		return ask(
			`Delete the archived chat “${title.replace(/\s+/g, " ")}” and close its terminals? This cannot be undone in the app.`,
			POLICY_CONFIRMATION_SCOPE,
		);
	}
	if (call.name === "remote_port" && effectiveArgs.action !== "list")
		return ask(
			`Allow this chat to ${effectiveArgs.action === "open" ? "open" : "close"} a private forward for port ${effectiveArgs.port}?`,
			POLICY_CONFIRMATION_SCOPE,
		);
	if (requiresManagedConfirmation(host.db.policy, call.name))
		return ask("Your administrator requires confirmation for this action.", POLICY_CONFIRMATION_SCOPE);
	if (policy?.kind === "ask") return ask(policy.reason, POLICY_CONFIRMATION_SCOPE);
	if (rule?.decision === "allow") return allowDecision;
	if (rule?.decision === "ask") return ask("Standing rule requires confirmation");

	if (ctx.channelId && agent) {
		const hasConv = await host.db.approvals.hasConversationAllowance(ctx.channelId, agent.id, call.name, scope);
		if (hasConv) return allowDecision;
	}

	const chatMode = ctx.channelId ? (await host.db.getChannel(ctx.channelId))?.approvalMode : null;
	const delegationNeedsApproval =
		delegated !== undefined &&
		agent !== undefined &&
		(delegated.toolPolicy === "auto_approve" ||
			delegated.enabledTools.some((tool) => !agent.enabledTools.includes(tool)));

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
	const { responseId, existing: previous } = await approvalCall(host.db, api, id);
	if (previous) {
		if (previous.status !== "pending") return previous.status === "allow_once";
		return { kind: "sleep", ...waitForDecision(previous.callKey).sleep, checkpoint: form };
	}
	const wait = await parkForApproval(
		host,
		api.runId,
		ctx.channelId,
		agent,
		{ id, name, responseId },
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
	call: Pick<ToolHookCall, "id" | "name"> & { responseId: number },
	args: Record<string, unknown>,
	argsHash: string,
	scope: string,
	reason: string,
): Promise<Extract<BeforeToolDecision, { kind: "sleep" }>> {
	const { approval, callKey, inserted } = await host.db.approvals.request({
		runId,
		channelId,
		agentId: agent?.id ?? "agent-tome",
		toolCallId: call.id,
		responseId: call.responseId,
		toolName: call.name,
		args,
		argsHash,
		scope,
		reason,
	});
	const fresh = await host.db.approvals.get(approval.id);
	if (fresh && fresh.status === "pending") {
		notifyApproval(host, fresh);
		if (inserted) await reportApproval(host, fresh);
	}
	return waitForDecision(callKey);
}

function waitForDecision(key: string): Extract<BeforeToolDecision, { kind: "sleep" }> {
	return { kind: "sleep", sleep: { signals: [{ signal: APPROVAL_SIGNAL, key }] } };
}
