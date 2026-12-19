import { GuestAuthorSchema } from "../sharing/contract.js";
import { Type, type Static } from "typebox";
import { ChannelStarterSchema } from "./channel-starter.js";
import { THINKING_LEVELS } from "../providers/contract.js";
import { TOOL_POLICY_MODES, ApprovalRequestSchema } from "../approvals/contract.js";
import { AgentSchema } from "../agents/contract.js";

export const SharedFileSchema = Type.Object({
	id: Type.String(),
	filename: Type.String(),
	mimeType: Type.String(),
	sizeBytes: Type.Number(),
	modality: Type.Enum(["image", "document"]),
	url: Type.String(),
});

export function inlineImage(mimeType: string) {
	return ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mimeType.toLowerCase());
}

export function canPreviewText(filename: string) {
	return /\.(?:md|txt|csv|tsv|json|jsonl|js|jsx|ts|tsx|html?|css|xml|yml|yaml|toml|sql|py|sh|rs|go|java|c|cpp|diff|log)$/i.test(
		filename,
	);
}

export const AttachmentSummarySchema = Type.Object({
	...SharedFileSchema.properties,
	channelId: Type.Union([Type.String(), Type.Null()]),
	createdAt: Type.String(),
});
export type AttachmentSummary = Static<typeof AttachmentSummarySchema>;

export const ChatFileSchema = Type.Object({
	...AttachmentSummarySchema.properties,
	origin: Type.Optional(Type.Enum(["artifact", "upload", "unknown"])),
	channelId: Type.String(),
	chatTitle: Type.String(),
});
export type ChatFile = Static<typeof ChatFileSchema>;

const messageOptions = {
	requestId: Type.Optional(Type.String({ minLength: 1, maxLength: 128, pattern: "^[a-zA-Z0-9_-]+$" })),
	attachmentIds: Type.Optional(Type.Array(Type.String())),
	skillSlug: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	provider: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	modelId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	thinkingLevel: Type.Optional(Type.Union([Type.Enum(THINKING_LEVELS), Type.Null()])),
};

export const CreateChannelSchema = Type.Object({
	profileId: Type.Optional(Type.String({ minLength: 1 })),
	projectId: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
	agentId: Type.Optional(Type.String({ minLength: 1 })),
	message: Type.Optional(Type.String()),
	readOnly: Type.Optional(Type.Boolean()),
	approvalMode: Type.Optional(Type.Union([Type.Enum(TOOL_POLICY_MODES), Type.Null()])),
	...messageOptions,
});
export type CreateChannelInput = Static<typeof CreateChannelSchema>;

export const SendMessageSchema = Type.Object({
	content: Type.String({ default: "" }),
	delivery: Type.Optional(Type.Enum(["steer", "followUp", "reject"])),
	...messageOptions,
});
export type SendMessageInput = Static<typeof SendMessageSchema>;

export type ChannelStarter = Static<typeof ChannelStarterSchema>;

export const ChannelSummarySchema = Type.Object({
	profileId: Type.String(),
	projectId: Type.Union([Type.String(), Type.Null()]),
	id: Type.String(),
	runtimeConversationId: Type.Number(),
	agentId: Type.String(),
	agentName: Type.String(),
	agentAvatarSeed: Type.String(),
	name: Type.String(),
	summary: Type.Union([Type.String(), Type.Null()]),
	opening: Type.Union([Type.String(), Type.Null()]),
	lastMessage: Type.Union([Type.String(), Type.Null()]),
	lastMessageRole: Type.Union([Type.Enum(["user", "assistant"]), Type.Null()]),
	lastMessageAt: Type.Union([Type.String(), Type.Null()]),
	lastReadAt: Type.Union([Type.String(), Type.Null()]),
	pinned: Type.Boolean(),
	busy: Type.Boolean(),
	waitingApproval: Type.Boolean(),
	movedTo: Type.Optional(Type.String()),
	startedBy: ChannelStarterSchema,
	parentChannelId: Type.Union([Type.String(), Type.Null()]),
	parentAgentId: Type.Union([Type.String(), Type.Null()]),
	subagentRole: Type.Union([Type.String(), Type.Null()]),
	modelProvider: Type.Union([Type.String(), Type.Null()]),
	modelId: Type.Union([Type.String(), Type.Null()]),
	thinkingLevel: Type.Union([Type.Enum(THINKING_LEVELS), Type.Null()]),
	approvalMode: Type.Union([Type.Enum(TOOL_POLICY_MODES), Type.Null()]),
	createdAt: Type.String(),
	updatedAt: Type.String(),
});

export type ChannelSummary = Static<typeof ChannelSummarySchema>;

export const SubagentRunSummarySchema = Type.Object({
	branch: Type.Optional(Type.String()),
	checkoutRemoved: Type.Optional(Type.Boolean()),
	id: Type.String(),
	parentChannelId: Type.String(),
	childChannelId: Type.String(),
	parentAgentId: Type.String(),
	targetAgentId: Type.String(),
	targetAgentName: Type.String(),
	targetAgentAvatarSeed: Type.String(),
	kind: Type.Enum(["subagent", "delegation"]),
	role: Type.String(),
	task: Type.String(),
	readOnly: Type.Boolean(),
	status: Type.Enum(["running", "waiting_approval", "completed", "failed", "cancelled"]),
	summary: Type.Union([Type.String(), Type.Null()]),
	error: Type.Union([Type.String(), Type.Null()]),
	createdAt: Type.String(),
	finishedAt: Type.Union([Type.String(), Type.Null()]),
});

export type SubagentRunSummary = Static<typeof SubagentRunSummarySchema>;

export const TranscriptToolCallSchema = Type.Object({
	/** True once execution has passed the tool gate. */
	executionStarted: Type.Optional(Type.Boolean()),
	parentCallId: Type.Optional(Type.String()),
	durationMs: Type.Optional(Type.Number()),
	argumentPreview: Type.Optional(Type.String()),
	omitted: Type.Optional(
		Type.Object({
			bytes: Type.Integer({ minimum: 0 }),
			lines: Type.Integer({ minimum: 0 }),
		}),
	),
	draft: Type.Optional(
		Type.Object({
			before: Type.Optional(Type.String({ maxLength: 1025 })),
			after: Type.Optional(Type.String({ maxLength: 1025 })),
			change: Type.Optional(Type.Integer({ minimum: 1 })),
		}),
	),
	subject: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
	id: Type.String(),
	name: Type.String(),
	arguments: Type.Record(Type.String(), Type.Unknown()),
	status: Type.Enum(["preparing", "running", "waiting_approval", "done", "error", "denied", "cancelled"]),
	result: Type.Optional(Type.String()),
	isError: Type.Optional(Type.Boolean()),
	details: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

export type TranscriptToolCall = Static<typeof TranscriptToolCallSchema>;

export const TranscriptMessageSchema = Type.Object({
	guest: Type.Optional(GuestAuthorSchema),
	id: Type.String(),
	role: Type.Enum(["user", "assistant"]),
	content: Type.String(),
	thinking: Type.Optional(Type.String()),
	isCompaction: Type.Optional(Type.Boolean()),
	forkEntryId: Type.Optional(Type.Number()),
	skillSlug: Type.Optional(Type.String()),
	skillTitle: Type.Optional(Type.String()),
	attachments: Type.Optional(Type.Array(AttachmentSummarySchema)),
	toolCalls: Type.Optional(Type.Array(TranscriptToolCallSchema)),
	errorMessage: Type.Optional(Type.String()),
	stopReason: Type.Optional(Type.String()),
	usage: Type.Optional(
		Type.Object({
			input: Type.Number(),
			cacheRead: Type.Number(),
			cacheWrite: Type.Number(),
			output: Type.Number(),
			totalTokens: Type.Number(),
			cost: Type.Number(),
		}),
	),
	createdAt: Type.String(),
});
export type TranscriptMessage = Static<typeof TranscriptMessageSchema>;

export const TranscriptPageSchema = Type.Object({
	messages: Type.Array(TranscriptMessageSchema),
	/** Inclusive upper bound for the next page of older entries. */
	earlierThrough: Type.Optional(Type.Number()),
});
export type TranscriptPage = Static<typeof TranscriptPageSchema>;

export const ChannelDetailSchema = Type.Object({
	...TranscriptPageSchema.properties,
	readOnly: Type.Optional(Type.Boolean()),
	channel: ChannelSummarySchema,
	agent: AgentSchema,
	pendingApprovals: Type.Array(ApprovalRequestSchema),
	subagents: Type.Array(SubagentRunSummarySchema),
	usage: Type.Object({
		inputTokens: Type.Number(),
		cacheReadTokens: Type.Number(),
		cacheWriteTokens: Type.Number(),
		outputTokens: Type.Number(),
		totalTokens: Type.Number(),
		cost: Type.Number(),
	}),
	streaming: Type.Object({
		active: Type.Boolean(),
		runId: Type.Union([Type.String(), Type.Null()]),
		text: Type.String(),
		thinking: Type.String(),
		thinkingActive: Type.Optional(Type.Boolean()),
		toolCalls: Type.Array(TranscriptToolCallSchema),
	}),
});
export type ChannelDetail = Static<typeof ChannelDetailSchema>;

export const UsageReportSchema = Type.Object({
	context: Type.Object({
		used: Type.Number(),
		window: Type.Union([Type.Number(), Type.Null()]),
		background: Type.Union([Type.Number(), Type.Null()]),
		blocking: Type.Union([Type.Number(), Type.Null()]),
		parts: Type.Array(Type.Object({ label: Type.String(), tokens: Type.Number() })),
	}),
	workspace: Type.Array(
		Type.Object({
			day: Type.String(),
			model: Type.String(),
			project: Type.String(),
			machine: Type.String(),
			scope: Type.Enum(["chat", "helper", "other"]),
			replies: Type.Number(),
			tokens: Type.Number(),
			cost: Type.Number(),
			unpriced: Type.Number(),
		}),
	),
});
export type UsageReport = Static<typeof UsageReportSchema>;
