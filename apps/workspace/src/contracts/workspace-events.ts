import { Type, type Static } from "typebox";
import { maxWidgetPacketBytes } from "../../plugins/attachments/contract.js";
import { OAuthSessionStateSchema } from "../../plugins/providers/contract.js";
import { ApprovalRequestSchema } from "../../plugins/approvals/contract.js";
import {
	ChannelSummarySchema,
	RetryScheduleSchema,
	SubagentRunSummarySchema,
	TranscriptToolCallSchema,
} from "../../plugins/chat/contract.js";
import { ComputerControlStateSchema, ComputerActivityEntrySchema } from "../../plugins/computer/contract.js";

/** Both ends of the object socket must accommodate the largest workspace request. */
export const workspaceObjectLimits = { maxBytes: maxWidgetPacketBytes } as const;

const stream = { channelId: Type.String(), runId: Type.String() };

export const ServerEventSchema = Type.Union([
	Type.Object({ type: Type.Literal("settings.updated") }),
	Type.Object({ type: Type.Literal("preferences.updated") }),
	Type.Object({ type: Type.Literal("agents.updated") }),
	Type.Object({ type: Type.Literal("tools.updated") }),
	Type.Object({ type: Type.Literal("services.updated") }),
	Type.Object({ type: Type.Literal("forwards.updated") }),
	Type.Object({ type: Type.Literal("device-work.updated"), channelId: Type.String() }),
	Type.Object({ type: Type.Literal("app.catalog"), appId: Type.String() }),
	Type.Object({ type: Type.Literal("ui.updated") }),
	Type.Object({
		type: Type.Literal("preview.updated"),
		channelId: Type.String(),
		path: Type.String(),
		revision: Type.String(),
		attachmentId: Type.Optional(Type.String()),
	}),
	Type.Object({ type: Type.Literal("discussion.updated"), channelId: Type.String() }),
	Type.Object({ type: Type.Literal("skills.updated") }),
	Type.Object({ type: Type.Literal("channel.synced"), channelId: Type.String() }),
	Type.Object({ type: Type.Literal("channel.updated"), channel: ChannelSummarySchema }),
	Type.Object({ type: Type.Literal("channel.deleted"), channelId: Type.String() }),
	Type.Object({ type: Type.Literal("queue.updated"), channelId: Type.String() }),
	Type.Object({ type: Type.Literal("compaction.updated"), channelId: Type.String() }),
	Type.Object({ type: Type.Literal("stream.start"), ...stream }),
	Type.Object({ type: Type.Literal("stream.turn_start"), ...stream }),
	Type.Object({ type: Type.Literal("stream.retry_scheduled"), ...stream, retry: RetryScheduleSchema }),
	Type.Object({ type: Type.Literal("stream.text_delta"), ...stream, delta: Type.String() }),
	Type.Object({ type: Type.Literal("stream.text_end"), ...stream, content: Type.String() }),
	Type.Object({ type: Type.Literal("stream.thinking_start"), ...stream }),
	Type.Object({ type: Type.Literal("stream.thinking_delta"), ...stream, delta: Type.String() }),
	Type.Object({ type: Type.Literal("stream.thinking_end"), ...stream, content: Type.String() }),
	Type.Object({ type: Type.Literal("stream.tool_preparing"), ...stream, toolCall: TranscriptToolCallSchema }),
	Type.Object({ type: Type.Literal("stream.tool_start"), ...stream, toolCall: TranscriptToolCallSchema }),
	Type.Object({ type: Type.Literal("stream.tool_parked"), ...stream, toolCall: TranscriptToolCallSchema }),
	Type.Object({
		type: Type.Literal("stream.tool_progress"),
		...stream,
		callId: Type.String(),
		name: Type.String(),
		output: Type.String(),
		omitted: TranscriptToolCallSchema.properties.omitted,
	}),
	Type.Object({
		type: Type.Literal("stream.tool_end"),
		...stream,
		assistantEntryId: Type.Optional(Type.Integer()),
		toolCall: TranscriptToolCallSchema,
	}),
	Type.Object({ type: Type.Literal("stream.end"), ...stream, error: Type.Optional(Type.String()) }),
	Type.Object({ type: Type.Literal("approval.pending"), approval: ApprovalRequestSchema }),
	Type.Object({ type: Type.Literal("approval.decided"), approval: ApprovalRequestSchema }),
	Type.Object({ type: Type.Literal("computer.activity"), entry: ComputerActivityEntrySchema }),
	Type.Object({ type: Type.Literal("computer.control"), state: ComputerControlStateSchema }),
	Type.Object({ type: Type.Literal("oauth.updated"), session: OAuthSessionStateSchema }),
	Type.Object({ type: Type.Literal("subagent.updated"), subagent: SubagentRunSummarySchema }),
]);

export type ServerEvent = Static<typeof ServerEventSchema>;
