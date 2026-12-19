import type { ChannelDetail, TranscriptToolCall } from "@tome/shared";
import type { ReactNode } from "react";
import type { ViewTab } from "../../../plugins/workspace/web/panel-layout.js";

export interface ConversationPanel {
	id: string;
	name: string;
	title: string;
	tools: readonly string[];
	icon?: typeof import("@hugeicons/core-free-icons").PencilEdit01Icon;
	card?: (
		tool: TranscriptToolCall,
		expanded: boolean,
	) => { badge?: ReactNode; status?: ReactNode; detail?: ReactNode; after?: ReactNode };
	pane?: (calls: TranscriptToolCall[], renderRow: (call: TranscriptToolCall) => ReactNode) => ReactNode;
	shortcut?: (calls: TranscriptToolCall[]) => string | undefined;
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
export function savedPanes(
	views: readonly ConversationPanel[],
	messages: readonly Pick<ChannelDetail["messages"][number], "role" | "toolCalls">[],
) {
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
	return panes.map((pane) => ({ pane, ids: new Set(pane.calls.map((call) => call.id)) }));
}

export function visiblePanes(saved: ReturnType<typeof savedPanes>, live?: TranscriptToolCall[]): SessionPane[] {
	const result: SessionPane[] = [];
	for (const { pane, ids } of saved) {
		let extra: TranscriptToolCall[] | undefined;
		if (live?.length) {
			const seen = new Set<string>();
			for (const call of live) {
				if (ids.has(call.id) || seen.has(call.id) || !accepts(pane.view, call)) continue;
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
