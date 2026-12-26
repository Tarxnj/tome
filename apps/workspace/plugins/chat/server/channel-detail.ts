import { lastTurnMessage } from "../latest-reply.js";
import { modelTimeout } from "../model-timeout.js";
import { type Conversation, type SqliteConversationStore, UserEntry } from "@tome/agent";
import type { Agent, ChannelDetail, ChannelSummary, TranscriptMessage, TranscriptToolCall } from "@tome/shared";
import { restrictTools, AgentContextState } from "../../../src/agent-context.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { onMachine } from "../../execution/server/remote-workspace.js";
import { readMessageQueue } from "./message-queue.js";
import { buildTranscript, visibleThinking } from "./transcript.js";
import { liveToolId, progressOutput, type LiveRunBuffer } from "./live-reply.js";
export async function readChannelDetail({
	db,
	store,
	channel,
	agent,
	conv,
	current,
	history,
}: {
	db: TomeDb;
	store: SqliteConversationStore;
	channel: ChannelSummary;
	agent: Agent;
	conv: Conversation | undefined;
	current: () => LiveRunBuffer | undefined;
	history: "recent" | "transfer" | "page";
}): Promise<ChannelDetail> {
	const channelId = channel.id;
	const page = conv ? await buildTranscript(db, conv, channelId, history) : { messages: [] };
	const { messages } = page;
	const pendingApprovals = await db.approvals.list({ channelId, status: "pending" });
	const subagents = await db.listSubagents(channelId);
	const messageQueue = history === "transfer" ? [] : await readMessageQueue(db, channel);

	let inputTokens = 0;
	let cacheReadTokens = 0;
	let cacheWriteTokens = 0;
	let outputTokens = 0;
	let totalTokens = 0;
	let cost = 0;
	if (conv) {
		try {
			const usageState = await conv.usage();
			for (const entry of [
				...Object.values(usageState.models),
				usageState.tools.generate_image,
				usageState.tools.classify,
			]) {
				if (!entry) continue;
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
			if (tc.status === "running" && pendingByCallId.has(tc.id)) tc.status = "waiting_approval";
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
			...(live.savedEntryId !== undefined && live.toolCalls.size > 0 && { assistantEntryId: live.savedEntryId }),
			...(live.retry && { retry: live.retry }),
			runId: live.runId,
			text: saved ? "" : live.text,
			thinking: saved ? "" : live.thinking,
			thinkingActive: !saved && live.thinkingActive === true,
			toolCalls: [...live.toolCalls.values()],
		};
	} else {
		let runId = conv ? (await store.getActiveRun(conv.id))?.runId : undefined;
		let persistedStreaming: ChannelDetail["streaming"] | null = null;
		if (conv && runId !== undefined) {
			try {
				const checkpoints = await conv.liveProgress();
				const currentRunId = (await store.getActiveRun(conv.id))?.runId;
				if (currentRunId !== runId) runId = currentRunId;
				else if (checkpoints.length > 0) {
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
							const id = liveToolId(cp.payload);
							const prev = toolMap.get(id);
							toolMap.set(id, {
								id,
								...(cp.payload.parentCallId !== undefined && { parentCallId: cp.payload.parentCallId }),
								name: cp.payload.toolName,
								arguments: prev?.arguments ?? {},
								status: pendingByCallId.has(id) ? "waiting_approval" : "running",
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

	const timeout =
		history !== "transfer" && !streaming.runId
			? await applySettlement(db, channel.runtimeConversationId, messages)
			: undefined;
	const context = await conv?.readState(AgentContextState);
	const assigned = onMachine(agent, context?.machine);
	return {
		readOnly: context?.readOnly ?? false,
		...(timeout && { modelTimeout: timeout }),
		channel: { ...channel, busy: streaming.runId !== null, waitingApproval: pendingApprovals.length > 0 },
		agent: { ...assigned, enabledTools: restrictTools(assigned.enabledTools, context?.allowedTools) },
		...page,
		...(messageQueue.length && { messageQueue }),
		pendingApprovals,
		subagents,
		usage: { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens, totalTokens, cost },
		streaming,
	};
}

async function applySettlement(db: TomeDb, conversation: number, messages: TranscriptMessage[]) {
	const last = lastTurnMessage(messages) ?? messages.at(-1);
	if (!last?.forkEntryId || last.errorMessage) return;
	if (last.role !== "user" && !last.toolCalls?.length && !last.isCompaction) return;

	if (last.toolCalls?.length) {
		const answered = await db.sqlite.get(
			`SELECT 1 FROM tome_submissions
			 WHERE conversation_id = ? AND status = 'done' AND type = 'input'
			   AND 'entry-' || json_extract(settlement_json, '$.answerEntryId') = ?
			 ORDER BY id DESC LIMIT 1`,
			conversation,
			last.id,
		);
		if (answered) {
			last.isToolAnswer = true;
			return;
		}
	}

	// A long sequence of tools can push the input off the page. Anchor the receipt to
	// the last stored entry we actually rendered, even if another request just arrived.
	const receipt = await db.sqlite.get<{ error: string | null }>(
		`SELECT json_extract(settlement_json, '$.error') AS error
		 FROM tome_submissions
		 WHERE conversation_id = ? AND status = 'unanswered' AND type = 'input'
		   AND entry_id = (
		     SELECT id FROM tome_entries
		     WHERE conversation_id = ? AND id <= ? AND kind IN (?, 'workspace.user')
		     ORDER BY id DESC LIMIT 1
		   )
		 ORDER BY id DESC LIMIT 1`,
		conversation,
		conversation,
		last.forkEntryId,
		UserEntry.kind,
	);
	return modelTimeout(receipt?.error)?.error;
}
