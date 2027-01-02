import { ContextMentionsSchema } from "./context-mentions.js";
export {
	ExtensionSuggestionSchema,
	type ExtensionSuggestion,
	ContextMentionsSchema,
	type ContextMention,
	mentionName,
	mentionLabel,
	mentionLimit,
} from "./context-mentions.js";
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

const modelImages = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
};
export const inlineImageFormats: Readonly<Record<string, string>> = Object.freeze({
	...modelImages,
	".avif": "image/avif",
	".bmp": "image/bmp",
});

const modelTypes = new Set(Object.values(modelImages));
const inlineTypes = new Set(Object.values(inlineImageFormats));
const playbackTypes: Readonly<Record<string, string>> = {
	".mp4": "video/mp4",
	".m4v": "video/mp4",
	".webm": "video/webm",
	".mov": "video/quicktime",
	".mp3": "audio/mpeg",
	".m4a": "audio/mp4",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
};

const playbackMimes = new Set(Object.values(playbackTypes));

export function playbackType(filename: string, mimeType?: string) {
	if (mimeType && playbackMimes.has(mimeType)) return mimeType;
	return playbackTypes[filename.slice(filename.lastIndexOf(".")).toLowerCase()];
}

export function inlineImage(mimeType: string) {
	return inlineTypes.has(mimeType.toLowerCase());
}
export function modelImage(mimeType: string) {
	return modelTypes.has(mimeType.toLowerCase());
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
	mentions: Type.Optional(ContextMentionsSchema),
	requestId: Type.Optional(Type.String({ minLength: 1, maxLength: 128, pattern: "^[a-zA-Z0-9_-]+$" })),
	attachmentIds: Type.Optional(Type.Array(Type.String())),
	skillSlug: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	templateRevision: Type.Optional(Type.String({ pattern: "^[0-9a-f]{64}$" })),
	templateExtras: Type.Optional(Type.Enum(["include", "omit"])),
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

export const ArchiveChatSchema = Type.Object(
	{ archived: Type.Boolean(), ifUpdatedAt: Type.String({ minLength: 1, maxLength: 64 }) },
	{ additionalProperties: false },
);
export type ArchiveChat = Static<typeof ArchiveChatSchema>;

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
	archived: Type.Optional(Type.Boolean()),
	busy: Type.Boolean(),
	waitingApproval: Type.Boolean(),
	movedTo: Type.Optional(Type.String()),
	movePending: Type.Optional(Type.Boolean()),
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
	/** While suspended the tool holds its place but consumes no worker. */
	parked: Type.Optional(Type.Enum(["sleep", "wait"])),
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
			beforeContext: Type.Optional(Type.Enum(["style", "script"])),
			after: Type.Optional(Type.String({ maxLength: 1025 })),
			afterContext: Type.Optional(Type.Enum(["style", "script"])),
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
	isToolAnswer: Type.Optional(Type.Literal(true)),
	isImported: Type.Optional(Type.Literal(true)),
	forkEntryId: Type.Optional(Type.Number()),
	skillSlug: Type.Optional(Type.String()),
	skillTitle: Type.Optional(Type.String()),
	mentions: messageOptions.mentions,
	templateRevision: Type.Optional(Type.String()),
	templateExtras: messageOptions.templateExtras,
	renderedPrompt: Type.Optional(Type.String()),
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

const QueuedInputSchema = Type.Object({
	status: Type.Enum(["queued", "unanswered"]),
	channelId: Type.String(),
	submissionId: Type.Integer(),
	delivery: Type.Enum(["steer", "followUp"]),
	content: Type.String(),
	guestName: Type.Optional(Type.String()),
	templateRevision: messageOptions.templateRevision,
	mentions: messageOptions.mentions,
	skillSlug: Type.Optional(Type.String()),
	attachments: Type.Optional(Type.Array(AttachmentSummarySchema)),
	fromOwner: Type.Optional(Type.Boolean()),
	requestId: Type.Optional(Type.String()),
});

export const CompactionResultSchema = Type.Object({
	status: Type.Enum(["compacted", "queued", "skipped", "failed"]),
	error: Type.Optional(Type.String()),
	cancelled: Type.Optional(Type.Literal(true)),
});
export type CompactionResult = Static<typeof CompactionResultSchema>;

export const RetryScheduleSchema = Type.Object({
	attempt: Type.Integer({ minimum: 1 }),
	retryAt: Type.Number(),
});

export const ChannelDetailSchema = Type.Object({
	compaction: Type.Optional(
		Type.Object({
			mode: Type.Enum(["manual", "blocking", "background"]),
			retryAt: Type.Optional(Type.Number()),
			runId: Type.Optional(Type.String()),
		}),
	),
	messageQueue: Type.Optional(Type.Array(QueuedInputSchema)),
	...TranscriptPageSchema.properties,
	modelTimeout: Type.Optional(Type.String()),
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
		retry: Type.Optional(RetryScheduleSchema),
		assistantEntryId: Type.Optional(Type.Integer()),
		active: Type.Boolean(),
		runId: Type.Union([Type.String(), Type.Null()]),
		text: Type.String(),
		thinking: Type.String(),
		thinkingActive: Type.Optional(Type.Boolean()),
		toolCalls: Type.Array(TranscriptToolCallSchema),
	}),
});
export type ChannelDetail = Static<typeof ChannelDetailSchema>;

const promptSize = { bytes: Type.Integer({ minimum: 0 }), tokens: Type.Integer({ minimum: 0 }) };
const promptText = { ...promptSize, redacted: Type.Boolean(), extension: Type.String() };
const PromptRequestSchema = Type.Object({
	id: Type.Integer({ minimum: 1 }),
	at: Type.Number(),
	provider: Type.String(),
	modelId: Type.String(),
	thinkingLevel: Type.String(),
	attempt: Type.Integer({ minimum: 1 }),
});
export const PromptCompositionSchema = Type.Object({
	prompt: Type.String(),
	...promptSize,
	redacted: Type.Boolean(),
	sections: Type.Array(Type.Object({ key: Type.String(), text: Type.String(), ...promptText })),
	tools: Type.Array(
		Type.Object({ name: Type.String(), nested: Type.Boolean(), declaration: Type.String(), ...promptText }),
	),
	extensions: Type.Array(
		Type.Object({
			name: Type.String(),
			tools: Type.Array(Type.String()),
			sections: Type.Array(Type.String()),
			hooks: Type.Array(Type.String()),
			wraps: Type.Array(Type.Object({ kind: Type.Enum(["tool", "section"]), target: Type.String() })),
		}),
	),
});
export const RecordedInstructionsSchema = Type.Object({
	...PromptCompositionSchema.properties,
	toolMenu: Type.String(),
	request: Type.Union([PromptRequestSchema, Type.Null()]),
	requests: Type.Array(PromptRequestSchema),
	next: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
});
export type RecordedInstructions = Static<typeof RecordedInstructionsSchema>;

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
