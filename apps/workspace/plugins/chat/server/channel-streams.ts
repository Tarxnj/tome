import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import { compactionMode, readActiveCompactions, type CompactionProgress, type DurableEngine } from "@tome/agent";
import type { AgentLoopOutput } from "@tome/agent/workflows";
import type { ActiveWork, ChannelDetail, ChannelSummary } from "@tome/shared";
import { HttpError } from "@tome/kit/http";
import { type ChatStreamEvent, forwardTurnEvent, type LiveRunBuffer } from "./live-reply.js";
import type { TomeDb } from "../../../src/storage/database.js";
import type { EventHub } from "../../../src/http/websocket-events.js";

/** Serialize stream events within each conversation, without blocking other chats. */
export class ChannelStreams {
	readonly active = new Map<string, LiveRunBuffer>();
	readonly #compactions = new Map<string, CompactionProgress>();
	#tracking?: { engine: DurableEngine; signal: AbortSignal };
	readonly #manualRequests = new Set<string>();
	readonly #channelByRuntimeId = new Map<number, string>();
	readonly #streamQueues = new Map<number, Promise<void>>();
	readonly #db: TomeDb;
	readonly #events: EventHub;
	readonly #summary: (channelId: string) => Promise<ChannelSummary | undefined>;
	readonly #cancelFinishedApprovals: (channelId: string, runId: string) => Promise<void>;
	constructor(
		db: TomeDb,
		events: EventHub,
		summary: (id: string) => Promise<ChannelSummary | undefined>,
		cancel: (id: string, runId: string) => Promise<void>,
	) {
		this.#db = db;
		this.#events = events;
		this.#summary = summary;
		this.#cancelFinishedApprovals = cancel;
	}

	activityByRun() {
		const byRun = new Map<string, Pick<ActiveWork, "runningTools" | "phase">>();
		for (const { runId, toolCalls, thinkingActive, retry, text, savedEntryId } of this.active.values()) {
			// A wrapper with parked children is waiting, just as its children are.
			const calls = [...toolCalls.values()].filter((call) => call.status === "running" && call.executionStarted);
			const parents = new Set(calls.map((call) => call.parentCallId));
			const runningTools = calls.filter((call) => !call.parked && !parents.has(call.id)).length;
			if (runningTools) byRun.set(runId, { runningTools });
			else if (calls.length) byRun.set(runId, { phase: "waiting_tool" });
			else if (retry) byRun.set(runId, { phase: "retrying" });
			else if (thinkingActive) byRun.set(runId, { phase: "thinking" });
			else if (text && !savedEntryId) byRun.set(runId, { phase: "replying" });
		}
		for (const { runId } of this.#compactions.values()) byRun.set(runId, { phase: "compacting" });
		return byRun;
	}

	remember(id: number, channelId: string) {
		this.#channelByRuntimeId.set(id, channelId);
	}

	async restoreCompactions(engine: DurableEngine, signal: AbortSignal) {
		this.#tracking = { engine, signal };
		for (const { conversationId, ...status } of await readActiveCompactions(
			engine,
			withAbortSignal(signal, BACKGROUND_CONTEXT),
		)) {
			const channelId = await this.#resolveChannelId(conversationId);
			if (channelId && !this.#compactions.has(channelId)) this.#trackCompaction(channelId, status);
		}
	}

	#trackCompaction(channelId: string, status: CompactionProgress) {
		if (this.#compactions.get(channelId)?.runId === status.runId) return;
		this.#compactions.set(channelId, status);
		// A worker can stop between committing the result and forwarding its final notification.
		if (!this.#tracking) return;
		const { engine, signal } = this.#tracking;
		void engine.waitForRun(status.runId, signal).then(
			() => this.finishCompaction(channelId, status.runId),
			() => {
				if (signal.aborted) return;
				process.emitWarning("Could not track a compaction.");
				this.finishCompaction(channelId, status.runId);
			},
		);
	}

	compaction(channelId: string): ChannelDetail["compaction"] {
		const active = this.#compactions.get(channelId);
		if (this.#manualRequests.has(channelId) && active?.mode !== "manual") return { mode: "manual" };
		return active;
	}
	async compact<T>(channelId: string, start: () => Promise<T>): Promise<T> {
		if (this.compaction(channelId)) throw new HttpError(409, "Context is already being compacted.");
		// Reserve before the first await. The engine serializes compactions but would run both requests.
		this.#manualRequests.add(channelId);
		try {
			return await start();
		} finally {
			this.#manualRequests.delete(channelId);
			if (this.#compactions.get(channelId)?.mode === "manual") this.#compactions.delete(channelId);
			this.#events.emit({ type: "compaction.updated", channelId });
		}
	}
	finishCompaction(channelId: string, runId: string) {
		if (this.#compactions.get(channelId)?.runId !== runId) return;
		this.#compactions.delete(channelId);
		if (!this.#manualRequests.has(channelId)) this.#events.emit({ type: "compaction.updated", channelId });
	}
	forget(id: number) {
		const channelId = this.#channelByRuntimeId.get(id);
		if (channelId) this.#compactions.delete(channelId);
		this.#channelByRuntimeId.delete(id);
	}
	async workerExited(id: number) {
		await this.#streamQueues.get(id);
		const channelId = await this.#resolveChannelId(id);
		if (!channelId) return;
		const live = this.active.get(channelId);
		if (!live) return channelId;
		const outcome = await this.#tracking?.engine.getRun<AgentLoopOutput>(live.runId).catch(() => {
			process.emitWarning("Could not check the reply after the chat worker exited.");
			return undefined;
		});
		if (this.active.get(channelId) !== live) return channelId;
		if (!outcome || outcome.status === "running") this.active.delete(channelId);
		else await this.#finishRun(channelId, live.runId, outcome.status === "completed" ? outcome.value : undefined);
		return channelId;
	}
	async drain() {
		await Promise.all(this.#streamQueues.values());
	}
	enqueue(event: ChatStreamEvent): void {
		const convId = Number(event.conversationId);
		const prev = this.#streamQueues.get(convId) ?? Promise.resolve();
		const next = prev
			.then(() => this.#handleStreamEvent(event))
			.catch(() => process.emitWarning(`Could not process ${event.type} for conversation ${convId}.`))
			.finally(() => {
				if (this.#streamQueues.get(convId) === next) {
					this.#streamQueues.delete(convId);
				}
			});
		this.#streamQueues.set(convId, next);
	}

	async #resolveChannelId(runtimeConversationId: number): Promise<string | undefined> {
		const cached = this.#channelByRuntimeId.get(runtimeConversationId);
		if (cached) return cached;
		const ch = await this.#db.getChannelByRuntimeId(runtimeConversationId);
		if (ch) {
			this.#channelByRuntimeId.set(runtimeConversationId, ch.id);
			return ch.id;
		}
		return undefined;
	}

	async #refresh(channelId: string) {
		try {
			const channel = await this.#summary(channelId);
			if (channel) this.#events.emit({ type: "channel.updated", channel });
		} catch {
			process.emitWarning("Could not refresh the conversation summary.");
		}
	}
	async #handleStreamEvent(event: ChatStreamEvent): Promise<void> {
		const channelId = await this.#resolveChannelId(Number(event.conversationId));
		if (!channelId) return;

		if (event.type === "compaction_start") {
			const mode = compactionMode(event.reason, event.blocking);
			this.#trackCompaction(channelId, { mode, runId: event.runId });
			this.#events.emit({ type: "compaction.updated", channelId });
			return;
		}
		if (event.type === "compaction_retry") {
			const active = this.#compactions.get(channelId);
			if (active?.runId !== event.runId) return;
			this.#compactions.set(channelId, { ...active, retryAt: event.retryAt });
			this.#events.emit({ type: "compaction.updated", channelId });
			return;
		}
		if (event.type === "compaction_end") {
			this.finishCompaction(channelId, event.runId);
			return;
		}
		if (event.type === "assistant_saved") {
			const live = this.active.get(channelId);
			if (live?.runId === event.runId) {
				live.savedEntryId = event.entryId;
				live.savedPreview = event.preview;
			}
			return;
		}

		if (event.type === "run_start" && this.active.get(channelId)?.runId === event.runId) return;
		if (event.type === "run_start" || (event.type !== "run_end" && !this.active.has(channelId))) {
			const buf: LiveRunBuffer = {
				channelId,
				runId: event.runId,
				text: "",
				thinking: "",
				toolCalls: new Map(),
			};
			this.active.set(channelId, buf);
			this.#events.emit({ type: "stream.start", channelId, runId: event.runId });
			await this.#refresh(channelId);
			if (event.type === "run_start") return;
		}

		if (event.type === "run_end") return this.#finishRun(channelId, event.runId, event.summary);
		forwardTurnEvent(event, channelId, this.active.get(channelId), this.#events);
	}

	async #finishRun(channelId: string, runId: string, summary: AgentLoopOutput | undefined) {
		const buf = this.active.get(channelId);
		if (buf?.runId === runId) this.active.delete(channelId);

		await this.#cancelFinishedApprovals(channelId, runId).catch(() =>
			process.emitWarning("Could not clear completed approvals. The host will retry on startup."),
		);
		if (buf && buf.runId !== runId) return;
		const compaction = this.#compactions.get(channelId);
		if (buf && compaction?.mode === "blocking") this.finishCompaction(channelId, compaction.runId);
		if (summary?.status === "done" && buf?.savedPreview && buf.savedEntryId === summary.answerEntryId) {
			await this.#db
				.updateChannel(channelId, {
					lastMessage: buf.savedPreview,
					lastMessageRole: "assistant",
					lastMessageAt: new Date().toISOString(),
				})
				.catch(() => process.emitWarning("Could not save the conversation summary."));
		}

		this.#events.emit({
			type: "stream.end",
			channelId,
			runId,
			...(summary?.error ? { error: summary.error } : {}),
		});
		await this.#refresh(channelId);
	}
}
