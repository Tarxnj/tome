import { draftKey, tabStorage } from "./device-preferences.js";
import { createEventSubscription } from "@tome/kit/client";
import {
	previewDraft,
	ServerEventSchema,
	type ChannelDetail,
	type TranscriptToolCall,
	type ComputerActivityEntry,
	type ComputerControlState,
	type OAuthSessionState,
	type ServerEvent,
	type BootstrapData,
} from "@tome/shared";
import type { QueryClient } from "@tanstack/react-query";
import { connectEventSocket } from "./session-socket.js";

type OAuthListener = (session: OAuthSessionState) => void;
type StreamErrorListener = (channelId: string, error: string) => void;

type ToolEvent = Extract<
	ServerEvent,
	{
		type:
			| "stream.tool_preparing"
			| "stream.tool_start"
			| "stream.tool_parked"
			| "stream.tool_progress"
			| "stream.tool_end";
	}
>;

export function updateToolRows(rows: TranscriptToolCall[], event: ToolEvent): TranscriptToolCall[] {
	const id = "toolCall" in event ? event.toolCall.id : event.callId;
	const index = rows.findIndex((row) => row.id === id);
	const previous = rows[index];
	if (previous) {
		if (previous.status !== "preparing" && previous.status !== "running" && previous.status !== "waiting_approval")
			return rows;
		if (event.type === "stream.tool_preparing" && previous.status !== "preparing") return rows;
	}
	const next: TranscriptToolCall =
		event.type === "stream.tool_progress"
			? {
					...(previous ?? { id, name: event.name, arguments: {} }),
					result: event.output,
					status: previous?.status === "waiting_approval" ? "waiting_approval" : "running",
				}
			: event.toolCall;
	if (event.type === "stream.tool_progress") {
		delete next.parked;
		if (event.omitted) next.omitted = event.omitted;
		else delete next.omitted;
	}
	return previous ? rows.with(index, next) : [...rows, next];
}

// A new turn clears the live rows before the history request necessarily returns.
function finishSavedTool(messages: ChannelDetail["messages"], event: Extract<ToolEvent, { type: "stream.tool_end" }>) {
	if (event.assistantEntryId === undefined) return messages;
	const id = `entry-${event.assistantEntryId}`;
	const index = messages.findLastIndex((message) => message.id === id);
	const message = messages[index];
	if (!message?.toolCalls) return messages;
	const call = message.toolCalls.find((item) => item.id === event.toolCall.id && item.name === event.toolCall.name);
	if (!call) return messages;
	const toolCalls = updateToolRows(message.toolCalls, {
		...event,
		toolCall: { ...event.toolCall, arguments: call.arguments },
	});
	return toolCalls === message.toolCalls ? messages : messages.with(index, { ...message, toolCalls });
}

type ToolStart = Extract<ServerEvent, { type: "stream.tool_start" }>;
const toolStartListeners = new Set<(event: ToolStart) => void>();
export function subscribeToolStarts(listener: (event: ToolStart) => void) {
	toolStartListeners.add(listener);
	return () => {
		toolStartListeners.delete(listener);
	};
}

function notify<Args extends unknown[]>(listeners: Set<(...args: Args) => void>, ...args: Args) {
	for (const listener of listeners) {
		try {
			listener(...args);
		} catch (error) {
			console.error("Workspace event listener failed", error);
		}
	}
}

const oauthListeners = new Set<OAuthListener>();
const streamErrorListeners = new Set<StreamErrorListener>();

export function subscribeOAuthEvents(listener: OAuthListener): () => void {
	oauthListeners.add(listener);
	return () => oauthListeners.delete(listener);
}

export function subscribeStreamErrors(listener: StreamErrorListener): () => void {
	streamErrorListeners.add(listener);
	return () => streamErrorListeners.delete(listener);
}

export function updateComputerStatus(queryClient: QueryClient, state: ComputerControlState) {
	const queryKey = ["computer-status", state.agentId];
	void queryClient.cancelQueries({ queryKey, exact: true });
	queryClient.setQueryData(queryKey, state);
}

export function startEventSocket(queryClient: QueryClient, onReconnecting: (pending: boolean) => void): () => void {
	// Invalidation alone reuses an unfinished first fetch, which can predate the event.
	function refreshSnapshot(queryKey: string[]) {
		void queryClient.cancelQueries({
			queryKey,
			fetchStatus: "fetching",
			predicate: (query) => query.state.data === undefined,
		});
		void queryClient.invalidateQueries({ queryKey });
	}

	function refreshTranscript(channelId: string, queued = false) {
		refreshSnapshot(["channel", channelId]);
		// An open parent can show a helper's queue without opening the helper's transcript.
		for (const [key, detail] of queryClient.getQueriesData<ChannelDetail>({
			queryKey: ["channel"],
			type: "active",
		})) {
			if (!detail?.subagents?.some((run) => run.childChannelId === channelId)) continue;
			if (queued || detail.messageQueue?.length || queryClient.isFetching({ queryKey: key })) {
				refreshSnapshot(["channel", detail.channel.id]);
			}
		}
	}

	function updateSnapshot<T>(key: string[], update: (data: T) => T) {
		queryClient.setQueryData<T>(key, (prev) => (prev === undefined ? undefined : update(prev)));
		if (queryClient.getQueryState(key)?.fetchStatus === "fetching") refreshSnapshot(key);
	}
	function updateBootstrap(update: (data: BootstrapData) => BootstrapData) {
		updateSnapshot(["bootstrap"], update);
	}

	const applyEvent = (event: ServerEvent) => {
		if ("runId" in event && event.type !== "stream.start") {
			const current = queryClient.getQueryData<ChannelDetail>(["channel", event.channelId]);
			const active = current?.streaming.runId;
			if (active && active !== event.runId) return;
			if (
				current &&
				!active &&
				!current.channel.busy &&
				event.type !== "stream.end" &&
				event.type !== "stream.turn_start"
			)
				return;
		}
		if (
			event.type === "approval.pending" ||
			event.type === "approval.decided" ||
			event.type === "queue.updated" ||
			event.type === "compaction.updated" ||
			event.type === "stream.tool_start" ||
			event.type === "stream.retry_scheduled" ||
			event.type === "stream.tool_parked" ||
			event.type === "stream.tool_end" ||
			event.type === "stream.turn_start" ||
			event.type === "stream.start" ||
			event.type === "stream.end"
		)
			refreshSnapshot(["active-work"]);
		switch (event.type) {
			case "app.catalog":
				refreshSnapshot(["app-catalog", event.appId]);
				break;
			case "preview.updated": {
				const queryKey = ["live-preview", event.channelId];
				if (queryClient.getQueryCache().find({ queryKey, type: "active" })) {
					void queryClient.cancelQueries({ queryKey, exact: true });
					queryClient.setQueryData(queryKey, previewDraft(event));
				}
				refreshSnapshot(["preview-session", event.channelId]);
				break;
			}
			case "discussion.updated":
				refreshSnapshot(["device-work"]);
				void queryClient.invalidateQueries({ queryKey: ["sharing", event.channelId] });
				refreshSnapshot(["bootstrap"]);
				break;
			case "compaction.updated":
				refreshSnapshot(["channel", event.channelId]);
				break;
			case "queue.updated":
				refreshTranscript(event.channelId, true);
				break;
			case "channel.synced":
				refreshTranscript(event.channelId, true);
				refreshSnapshot(["owner-machines"]);
				break;
			case "channel.updated": {
				if (!event.channel.busy) void queryClient.invalidateQueries({ queryKey: ["chat-files"] });
				updateBootstrap((prev) => {
					const rest = prev.channels.filter((c) => c.id !== event.channel.id);
					const channels = [event.channel, ...rest].sort((a, b) => {
						if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
						return (b.lastMessageAt ?? b.updatedAt).localeCompare(a.lastMessageAt ?? a.updatedAt);
					});
					return { ...prev, channels };
				});
				queryClient.setQueryData<ChannelDetail>(["channel", event.channel.id], (prev) =>
					prev ? { ...prev, channel: event.channel } : prev,
				);
				break;
			}
			case "channel.deleted": {
				tabStorage.write(draftKey(event.channelId), null);
				void queryClient.invalidateQueries({ queryKey: ["chat-files"] });
				updateBootstrap((prev) => ({
					...prev,
					channels: prev.channels.filter((c) => c.id !== event.channelId),
					activeSubagents: prev.activeSubagents.filter(
						(run) => run.parentChannelId !== event.channelId && run.childChannelId !== event.channelId,
					),
				}));
				queryClient.removeQueries({ queryKey: ["channel", event.channelId] });
				queryClient.setQueriesData<ChannelDetail>({ queryKey: ["channel"] }, (detail) => {
					if (!detail?.subagents.some((run) => run.childChannelId === event.channelId)) return undefined;
					return {
						...detail,
						subagents: detail.subagents.filter((run) => run.childChannelId !== event.channelId),
					};
				});
				break;
			}
			case "stream.start": {
				queryClient.setQueryData<ChannelDetail>(["channel", event.channelId], (prev) =>
					prev
						? {
								...prev,
								channel: { ...prev.channel, busy: true },
								streaming: { active: true, runId: event.runId, text: "", thinking: "", toolCalls: [] },
							}
						: prev,
				);
				break;
			}
			case "stream.retry_scheduled":
			case "stream.turn_start": {
				queryClient.setQueryData<ChannelDetail>(["channel", event.channelId], (prev) => {
					if (!prev) return prev;
					return {
						...prev,
						streaming: {
							active: true,
							runId: event.runId,
							text: "",
							thinking: "",
							toolCalls: [],
							...(event.type === "stream.retry_scheduled" && { retry: event.retry }),
						},
					};
				});
				refreshTranscript(event.channelId);
				break;
			}
			case "stream.text_delta":
			case "stream.text_end":
			case "stream.thinking_start":
			case "stream.thinking_delta":
			case "stream.thinking_end": {
				queryClient.setQueryData<ChannelDetail>(["channel", event.channelId], (prev) => {
					if (!prev) return prev;
					const streaming = { ...prev.streaming, active: true, runId: event.runId };
					delete streaming.retry;
					if (event.type === "stream.text_delta") streaming.text += event.delta;
					else if (event.type === "stream.text_end") streaming.text = event.content;
					else {
						streaming.thinkingActive = event.type !== "stream.thinking_end";
						if (event.type === "stream.thinking_start" && streaming.thinking) streaming.thinking += "\n";
						if (event.type === "stream.thinking_delta") streaming.thinking += event.delta;
						if (event.type === "stream.thinking_end") streaming.thinking = event.content;
					}
					return { ...prev, streaming };
				});
				break;
			}
			case "stream.tool_preparing":
			case "stream.tool_start":
			case "stream.tool_parked":
			case "stream.tool_progress":
			case "stream.tool_end": {
				if (event.type === "stream.tool_end" && event.toolCall.name === "git_review") {
					refreshSnapshot(["git-review"]);
					refreshSnapshot(["git-review-history"]);
				}
				const key = ["channel", event.channelId];
				const current = queryClient.getQueryData<ChannelDetail>(key);
				if (current) {
					const { retry: _, ...streaming } = current.streaming;
					const toolCalls = updateToolRows(streaming.toolCalls, event);
					if (toolCalls === streaming.toolCalls) break;
					if (event.type === "stream.tool_end" && event.assistantEntryId !== undefined)
						streaming.assistantEntryId = event.assistantEntryId;
					queryClient.setQueryData<ChannelDetail>(key, {
						...current,
						...(event.type === "stream.tool_end" && { messages: finishSavedTool(current.messages, event) }),
						streaming: { ...streaming, active: true, runId: event.runId, toolCalls },
					});
				}
				if (event.type === "stream.tool_start") notify(toolStartListeners, event);
				if (event.type === "stream.tool_end") void queryClient.invalidateQueries({ queryKey: key });
				break;
			}
			case "stream.end": {
				queryClient.setQueryData<ChannelDetail>(["channel", event.channelId], (prev) => {
					if (!prev) return prev;
					return {
						...prev,
						channel: { ...prev.channel, busy: false },
						// Keep the last successful draft on screen until the saved transcript arrives.
						streaming: {
							active: false,
							runId: null,
							text: event.error ? "" : prev.streaming.text,
							thinking: "",
							toolCalls: [],
						},
					};
				});
				if (event.error) {
					notify(streamErrorListeners, event.channelId, event.error);
				}
				refreshTranscript(event.channelId);
				refreshSnapshot(["bootstrap"]);
				void queryClient.invalidateQueries({ queryKey: ["usage"] });
				void queryClient.invalidateQueries({ queryKey: ["audit"] });
				break;
			}
			case "approval.pending": {
				updateBootstrap((prev) => {
					const rest = prev.pendingApprovals.filter((a) => a.id !== event.approval.id);
					return { ...prev, pendingApprovals: [event.approval, ...rest] };
				});
				queryClient.setQueryData<ChannelDetail>(["channel", event.approval.channelId], (prev) => {
					if (!prev) return prev;
					const rest = prev.pendingApprovals.filter((a) => a.id !== event.approval.id);
					const toolCalls = prev.streaming.toolCalls.map((t) =>
						t.id === event.approval.toolCallId ? { ...t, status: "waiting_approval" as const } : t,
					);
					return {
						...prev,
						pendingApprovals: [event.approval, ...rest],
						streaming: { ...prev.streaming, toolCalls },
					};
				});
				refreshSnapshot(["channel", event.approval.channelId]);
				break;
			}
			case "approval.decided": {
				updateBootstrap((prev) => ({
					...prev,
					pendingApprovals: prev.pendingApprovals.filter((a) => a.id !== event.approval.id),
				}));
				queryClient.setQueryData<ChannelDetail>(["channel", event.approval.channelId], (prev) =>
					prev
						? { ...prev, pendingApprovals: prev.pendingApprovals.filter((a) => a.id !== event.approval.id) }
						: prev,
				);
				refreshSnapshot(["channel", event.approval.channelId]);
				void queryClient.invalidateQueries({ queryKey: ["approval-rules"] });
				break;
			}
			case "ui.updated":
				refreshSnapshot(["extension-views"]);
				break;
			case "preferences.updated":
				refreshSnapshot(["interface-preferences"]);
				break;
			case "agents.updated":
			case "settings.updated":
				if (event.type === "agents.updated") {
					refreshSnapshot(["device-work"]);
					refreshSnapshot(["agent"]);
					refreshSnapshot(["channel"]);
					refreshSnapshot(["chat-files"]);
				}
				refreshSnapshot(["context-suggestions"]);
				refreshSnapshot(["bootstrap"]);
				break;
			case "device-work.updated":
				refreshSnapshot(["device-work", event.channelId]);
				break;
			case "forwards.updated":
				refreshSnapshot(["machines"]);
				break;
			case "services.updated":
				refreshSnapshot(["app-services"]);
				refreshSnapshot(["optional-apps"]);
				break;
			case "skills.updated":
			case "tools.updated": {
				if (event.type === "skills.updated") {
					refreshSnapshot(["project-skills"]);
					refreshSnapshot(["prompt-templates"]);
				}
				if (event.type === "tools.updated") {
					refreshSnapshot(["context-suggestions"]);
					void queryClient.invalidateQueries({ queryKey: ["agent"] });
					refreshSnapshot(["extension-views"]);
					refreshSnapshot(["host-modules"]);
				}
				refreshSnapshot(["bootstrap"]);
				break;
			}
			case "computer.activity": {
				if (event.entry.kind === "write_file" && !event.entry.failed && !event.entry.refused) {
					void queryClient.invalidateQueries({ queryKey: ["workspace-files", event.entry.agentId] });
					void queryClient.invalidateQueries({ queryKey: ["workspace-file", event.entry.agentId] });
				}
				updateSnapshot<ComputerActivityEntry[]>(["computer-activity", event.entry.agentId], (prev) => {
					if (prev.some((entry) => entry.id === event.entry.id)) return prev;
					return [...prev, event.entry].slice(-120);
				});
				break;
			}
			case "computer.control": {
				updateComputerStatus(queryClient, event.state);
				break;
			}
			case "oauth.updated": {
				notify(oauthListeners, event.session);
				if (event.session.status === "completed") {
					refreshSnapshot(["bootstrap"]);
				}
				break;
			}
			case "subagent.updated": {
				queryClient.setQueryData<ChannelDetail>(["channel", event.subagent.parentChannelId], (prev) => {
					if (!prev) return prev;
					const rest = prev.subagents.filter((s) => s.id !== event.subagent.id);
					return { ...prev, subagents: [event.subagent, ...rest] };
				});
				updateBootstrap((prev) => {
					const rest = prev.activeSubagents.filter((s) => s.id !== event.subagent.id);
					const isActive = event.subagent.status === "running" || event.subagent.status === "waiting_approval";
					return { ...prev, activeSubagents: isActive ? [event.subagent, ...rest] : rest };
				});
				break;
			}
		}
	};

	return connectEventSocket(
		createEventSubscription(ServerEventSchema, {
			apply: applyEvent,
			disconnected: () => onReconnecting(true),
			refresh(reason) {
				if (reason === "initial") {
					for (const key of [
						"extension-views",
						"interface-preferences",
						"bootstrap",
						"channel",
						"live-preview",
						"preview-session",
						"device-work",
					])
						refreshSnapshot([key]);
					return;
				}
				if (reason === "reconnect") {
					onReconnecting(false);
					window.dispatchEvent(new Event("tome:reconnected"));
				}
				refreshSnapshot([]);
			},
		}),
	);
}
