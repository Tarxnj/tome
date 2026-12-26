import type { IconSvgElement } from "@hugeicons/react";
import type { TranscriptMessage, TranscriptToolCall } from "@tome/shared";
import type { ReactNode } from "react";
import { lastTurnMessage } from "../../../plugins/chat/latest-reply.js";
import { matchingToolCalls } from "../../../plugins/chat/live-tools.js";
import type { ViewTab } from "../../../plugins/workspace/web/panel-layout.js";

export interface ConversationPanel {
	id: string;
	name: string;
	title: string;
	tools: readonly string[];
	icon?: IconSvgElement;
	card?: (
		tool: TranscriptToolCall,
		expanded: boolean,
	) => { badge?: ReactNode; status?: ReactNode; detail?: ReactNode; after?: ReactNode };
	pane?: (
		calls: TranscriptToolCall[],
		renderRow: (call: TranscriptToolCall, defaultOpen?: boolean) => ReactNode,
	) => ReactNode;
	shortcut?: (calls: TranscriptToolCall[]) => { label: string; detail?: ReactNode; description?: string } | undefined;
	currentTurn?: boolean;
	includeInPane?: (call: TranscriptToolCall) => boolean;
	command: string;
}
export interface SessionPane {
	tab: ViewTab;
	view: ConversationPanel;
	calls: TranscriptToolCall[];
}

function accepts(view: ConversationPanel, call: TranscriptToolCall) {
	return view.tools.includes(call.name) && (view.includeInPane?.(call) ?? true);
}

// A stream update changes only the live calls. Retain the saved rows until history changes.
export function savedPanes(views: readonly ConversationPanel[], messages: readonly TranscriptMessage[]) {
	const start = Math.max(
		0,
		messages.findLastIndex((message) => message.role === "user"),
	);
	const panes: SessionPane[] = [];
	for (const view of views) {
		if (!view.pane) continue;
		const calls: TranscriptToolCall[] = [];
		for (let i = view.currentTurn ? start : 0; i < messages.length; ++i) {
			const batch = messages[i]?.toolCalls;
			if (batch) for (const call of batch) if (accepts(view, call)) calls.push(call);
		}
		panes.push({ view, tab: `view:${view.id}`, calls });
	}
	return { panes, latest: lastTurnMessage(messages) };
}

export function visiblePanes(
	saved: ReturnType<typeof savedPanes>,
	live?: TranscriptToolCall[],
	assistantEntryId?: number,
): SessionPane[] {
	const matches = matchingToolCalls(saved.latest, live, assistantEntryId);
	const result: SessionPane[] = [];
	for (const pane of saved.panes) {
		let extra: TranscriptToolCall[] | undefined;
		if (live?.length) {
			const seen = new Set<string>();
			for (const call of live) {
				const prior = matches?.get(call.id);
				if (seen.has(call.id) || (prior && accepts(pane.view, prior)) || !accepts(pane.view, call)) continue;
				seen.add(call.id);
				extra ??= [];
				extra.push(call);
			}
		}
		if (extra) result.push({ ...pane, calls: pane.calls.concat(extra) });
		else if (pane.calls.length) result.push(pane);
	}
	return result;
}
