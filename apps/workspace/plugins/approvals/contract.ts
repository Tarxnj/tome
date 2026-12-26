import { Type, type Static } from "typebox";
import { ChannelStarterSchema } from "../chat/channel-starter.js";

export const TOOL_POLICY_MODES = ["ask_destructive", "ask_always", "auto_approve"] as const;

export type ToolPolicyMode = (typeof TOOL_POLICY_MODES)[number];

export function projectApprovalDefault(profile: ToolPolicyMode, project: ToolPolicyMode): ToolPolicyMode {
	if (profile === "ask_always" || project === "ask_always") return "ask_always";
	if (profile === "ask_destructive" || project === "ask_destructive") return "ask_destructive";
	return "auto_approve";
}

export const approvalLabels = {
	ask_destructive: "Ask for actions",
	ask_always: "Ask each time",
	auto_approve: "Auto-approve",
} as const satisfies Record<ToolPolicyMode, string>;

export const APPROVAL_DECISIONS = ["allow_once", "allow_conversation", "allow_always", "deny"] as const;

export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
export const APP_SIGN_IN_SCOPE = "app:sign-in";
export const GOOGLE_CONFIRMATION_SCOPE = "google:confirm-once";

export const POLICY_CONFIRMATION_SCOPE = "policy:confirm-once";

export function requiresSingleApproval(scope: string) {
	return scope === APP_SIGN_IN_SCOPE || scope === GOOGLE_CONFIRMATION_SCOPE || scope === POLICY_CONFIRMATION_SCOPE;
}

export const ApprovalRequestSchema = Type.Object({
	id: Type.String(),
	runId: Type.String(),
	channelId: Type.String(),
	agentId: Type.String(),
	agentName: Type.String(),
	toolCallId: Type.String(),
	toolName: Type.String(),
	args: Type.Record(Type.String(), Type.Unknown()),
	scope: Type.String(),
	reason: Type.String(),
	status: Type.Enum(["pending", ...APPROVAL_DECISIONS, "cancelled"]),
	createdAt: Type.String(),
	decidedAt: Type.Union([Type.String(), Type.Null()]),
});

export type ApprovalRequest = Static<typeof ApprovalRequestSchema>;

export const ApprovalRuleSchema = Type.Object({
	id: Type.String(),
	agentId: Type.String(),
	agentName: Type.Union([Type.String(), Type.Null()]),
	toolName: Type.String(),
	scopePattern: Type.String(),
	scopeMatch: Type.Enum(["exact", "pattern"]),
	legacyMcp: Type.Optional(Type.Literal(true)),
	decision: Type.Enum(["allow", "deny", "ask"]),
	createdAt: Type.String(),
});
export type ApprovalRule = Static<typeof ApprovalRuleSchema>;

export const CreateApprovalRuleSchema = Type.Object({
	agentId: Type.String({ minLength: 1, default: "*" }),
	toolName: Type.String({ trim: true, minLength: 1, maxLength: 120 }),
	scopePattern: Type.String({ trim: true, maxLength: 240, default: "*" }),
	decision: Type.Enum(["allow", "deny", "ask"]),
});

export type CreateApprovalRuleInput = Static<typeof CreateApprovalRuleSchema>;

export const AuditOutcomeSchema = Type.Enum(["allowed", "refused", "did-not-happen"]);

export const AuditEventSchema = Type.Object({
	id: Type.String(),
	agentId: Type.Union([Type.String(), Type.Null()]),
	agentName: Type.Union([Type.String(), Type.Null()]),
	channelId: Type.Union([Type.String(), Type.Null()]),
	startedBy: Type.Union([ChannelStarterSchema, Type.Literal("system")]),
	action: Type.String(),
	toolName: Type.Union([Type.String(), Type.Null()]),
	subject: Type.String(),
	outcome: AuditOutcomeSchema,
	decision: Type.String(),
	createdAt: Type.String(),
});
export type AuditEvent = Static<typeof AuditEventSchema>;

export const ActiveWorkSchema = Type.Object({
	channelId: Type.String(),
	agentId: Type.String(),
	profileId: Type.String(),
	parentChannelId: Type.Union([Type.String(), Type.Null()]),
	state: Type.Enum([
		"approval",
		"queued",
		"running",
		"waiting",
		"worker",
		"capacity",
		"timer",
		"children",
		"finishing",
	]),
	tasks: Type.Integer({ minimum: 1 }),
	runningTools: Type.Optional(Type.Integer({ minimum: 1 })),
	phase: Type.Optional(Type.Enum(["thinking", "replying", "retrying", "compacting", "waiting_tool"])),
	steering: Type.Integer({ minimum: 0, default: 0 }),
	followUps: Type.Integer({ minimum: 0, default: 0 }),
	wakeAt: Type.Optional(Type.Number()),
});
export type ActiveWork = Static<typeof ActiveWorkSchema>;
