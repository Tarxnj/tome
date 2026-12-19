import type { Conversation, SqliteConversationStore } from "@tome/agent";
import type { Agent, ChannelDetail, ChannelSummary, TranscriptToolCall } from "@tome/shared";
import { AgentContextState } from "../../../src/agent-context.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { onMachine } from "../../execution/server/remote-workspace.js";
import { buildTranscript, visibleThinking } from "./transcript.js";
import { progressOutput, type LiveRunBuffer } from "./live-reply.js";
export async function readChannelDetail({
	db,
	store,
	channel,
	agent,
	conv,
	runId,
	current,
	history,
}: {
	db: TomeDb;
	store: SqliteConversationStore;
	channel: ChannelSummary;
	agent: Agent;
	conv: Conversation | undefined;
	runId: string | undefined;
	current: () => LiveRunBuffer | undefined;
	history: "recent" | "transfer" | "page";
}): Promise<ChannelDetail> {
	const channelId = channel.id;
	const busy = channel.busy || runId !== undefined;
	const page = conv ? await buildTranscript(db, conv, channelId, history) : { messages: [] };
	const { messages } = page;
	const pendingApprovals = await db.listApprovals({ channelId, status: "pending" });
	const subagents = await db.listSubagents(channelId);

	let inputTokens = 0;
	let cacheReadTokens = 0;
	let cacheWriteTokens = 0;
	let outputTokens = 0;
	let totalTokens = 0;
	let cost = 0;
	if (conv) {
		try {
			const usageState = await conv.usage();
			for (const entry of Object.values(usageState.models)) {
				inputTokens += entry.input;
				cacheReadTokens += entry.cacheRead;
				cacheWriteTokens += entry.cacheWrite;
				outputTokens += entry.output;
				totalTokens += entry.totalTokens;
				cost += entry.cost?.total ?? 0;
			}
		} catch {
			process.emitWarning(`Usage unavailable for conversation ${channelId}`);
		}
	}

	const pendingByCallId = new Set(pendingApprovals.map((a) => a.toolCallId));
	for (const msg of messages) {
		if (!msg.toolCalls) continue;
		for (const tc of msg.toolCalls) {
			if (pendingByCallId.has(tc.id)) tc.status = "waiting_approval";
		}
	}

	let streaming: ChannelDetail["streaming"];
	const live = current();
	if (live) {
		// The parent run can outlive its saved answer while waiting on a child.
		const saved =
			live.savedEntryId !== undefined && messages.some((message) => message.id === `entry-${live.savedEntryId}`);
		streaming = {
			active: !saved || live.toolCalls.size > 0,
			runId: live.runId,
			text: saved ? "" : live.text,
			thinking: saved ? "" : live.thinking,
			thinkingActive: !saved && live.thinkingActive === true,
			toolCalls: [...live.toolCalls.values()],
		};
	} else {
		let persistedStreaming: ChannelDetail["streaming"] | null = null;
		if (conv && runId !== undefined) {
			try {
				const checkpoints = await store.listProgress(conv.id, { runId });
				if (checkpoints.length > 0) {
					let text = "";
					let thinking = "";
					const toolMap = new Map<string, TranscriptToolCall>();
					for (const cp of checkpoints) {
						if (cp.payload.kind === "model") {
							thinking += visibleThinking(cp.payload.message.content);
							for (const block of cp.payload.message.content) {
								if (block.type === "text") text += block.text;
								else if (block.type === "toolCall") {
									toolMap.set(block.id, {
										...toolMap.get(block.id),
										id: block.id,
										name: block.name,
										arguments: block.arguments ?? {},
										status: pendingByCallId.has(block.id) ? "waiting_approval" : "running",
									});
								}
							}
						} else if (cp.payload.kind === "tool") {
							const prev = toolMap.get(cp.payload.callId);
							toolMap.set(cp.payload.callId, {
								id: cp.payload.callId,
								name: cp.payload.toolName,
								arguments: prev?.arguments ?? {},
								status: pendingByCallId.has(cp.payload.callId) ? "waiting_approval" : "running",
								...progressOutput(cp.payload),
							});
						}
					}
					persistedStreaming = {
						active: true,
						runId,
						text,
						thinking,
						toolCalls: [...toolMap.values()],
					};
				}
			} catch {
				process.emitWarning(`Could not load saved progress for conversation ${channelId}`);
			}
		}
		streaming = persistedStreaming ?? {
			active: false,
			runId: runId ?? null,
			text: "",
			thinking: "",
			toolCalls: [],
		};
	}

	const context = await conv?.readState(AgentContextState);
	return {
		readOnly: context?.readOnly ?? false,
		channel: { ...channel, busy: busy || streaming.active },
		agent: onMachine(agent, context?.machine),
		...page,
		pendingApprovals,
		subagents,
		usage: { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens, totalTokens, cost },
		streaming,
	};
}
