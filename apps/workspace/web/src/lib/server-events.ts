import { decodeEvent } from "@tome/spine/protocol";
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
import { connectSessionSocket } from "./session-socket.js";

type OAuthListener = (session: OAuthSessionState) => void;
type StreamErrorListener = (channelId: string, error: string) => void;

type ToolEvent = Extract<
	ServerEvent,
	{ type: "stream.tool_preparing" | "stream.tool_start" | "stream.tool_progress" | "stream.tool_end" }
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
		if (event.omitted) next.omitted = event.omitted;
		else delete next.omitted;
	}
	return previous ? rows.with(index, next) : [...rows, next];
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
	let closed = false;

	// Invalidation alone reuses an unfinished first fetch, which can predate the event.
	function refreshSnapshot(queryKey: string[]) {
		void queryClient.cancelQueries({
			queryKey,
			fetchStatus: "fetching",
			predicate: (query) => query.state.data === undefined,
		});
		void queryClient.invalidateQueries({ queryKey });
	}

	function updateBootstrap(update: (data: BootstrapData) => BootstrapData) {
		const key = ["bootstrap"];
		queryClient.setQueryData<BootstrapData>(key, (prev) => prev && update(prev));
		if (queryClient.isFetching({ queryKey: key, exact: true })) refreshSnapshot(key);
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
		switch (event.type) {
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
				void queryClient.invalidateQueries({ queryKey: ["sharing", event.channelId] });
				refreshSnapshot(["bootstrap"]);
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
				void queryClient.invalidateQueries({ queryKey: ["chat-files"] });
				updateBootstrap((prev) => ({
					...prev,
					channels: prev.channels.filter((c) => c.id !== event.channelId),
				}));
				queryClient.removeQueries({ queryKey: ["channel", event.channelId] });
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
			case "stream.turn_start": {
				queryClient.setQueryData<ChannelDetail>(["channel", event.channelId], (prev) => {
					if (!prev) return prev;
					return {
						...prev,
						streaming: { active: true, runId: event.runId, text: "", thinking: "", toolCalls: [] },
					};
				});
				void queryClient.invalidateQueries({ queryKey: ["channel", event.channelId] });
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
			case "stream.tool_progress":
			case "stream.tool_end": {
				const key = ["channel", event.channelId];
				const current = queryClient.getQueryData<ChannelDetail>(key);
				if (current) {
					const { streaming } = current;
					const toolCalls = updateToolRows(streaming.toolCalls, event);
					if (toolCalls === streaming.toolCalls) break;
					queryClient.setQueryData<ChannelDetail>(key, {
						...current,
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
						streaming: { active: false, runId: null, text: "", thinking: "", toolCalls: [] },
					};
				});
				if (event.error) {
					notify(streamErrorListeners, event.channelId, event.error);
				}
				refreshSnapshot(["channel", event.channelId]);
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
			case "skills.updated":
			case "tools.updated": {
				if (event.type === "tools.updated") {
					void queryClient.invalidateQueries({ queryKey: ["agent"] });
					refreshSnapshot(["extension-views"]);
					refreshSnapshot(["host-modules"]);
					refreshSnapshot(["app-services"]);
					refreshSnapshot(["optional-apps"]);
				}
				refreshSnapshot(["bootstrap"]);
				break;
			}
			case "computer.activity": {
				if (event.entry.kind === "write_file" && !event.entry.failed && !event.entry.refused) {
					void queryClient.invalidateQueries({ queryKey: ["workspace-files", event.entry.agentId] });
					void queryClient.invalidateQueries({ queryKey: ["workspace-file", event.entry.agentId] });
				}
				queryClient.setQueryData<ComputerActivityEntry[]>(["computer-activity", event.entry.agentId], (prev) => {
					if (!prev) return prev;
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

	const disconnect = connectSessionSocket("/ws/events", {
		disconnected: () => onReconnecting(true),
		opened: (_socket, reconnected) => {
			if (reconnected) {
				onReconnecting(false);
				window.dispatchEvent(new Event("tome:reconnected"));
				refreshSnapshot([]);
			} else {
				refreshSnapshot(["extension-views"]);
				refreshSnapshot(["bootstrap"]);
				refreshSnapshot(["channel"]);
				refreshSnapshot(["live-preview"]);
				refreshSnapshot(["preview-session"]);
			}
		},
		message: (msg) => {
			if (closed) return;
			const event = decodeEvent(ServerEventSchema, msg.data);
			if (event) applyEvent(event);
		},
	});
	return () => {
		closed = true;
		disconnect();
	};
}
