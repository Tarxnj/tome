import { useLabels } from "@/lib/language";
import type { ContextMention, ChannelDetail, ToolView, TranscriptToolCall as Tool } from "@tome/shared";
import { createContext, useMemo, useContext } from "react";
import { Button } from "../components/ui/primitives";
import { ExtensionFrame } from "../../../plugins/extension-manager/web/extension-frame";
import { useUiExtensions } from "../../../plugins/extension-manager/web/ui-extensions";
import type { ViewTab, WorkspaceTab } from "../../../plugins/workspace/web/panel-layout";
import { type ConversationPanel, savedPanes, visiblePanes } from "./session-panes";
import { changesView } from "../../../plugins/coding/web/changes";

export type FileLocation = { folder: string; page?: number; file?: string };

export type DocumentSelection = {
	id: string;
	choose: (id: string) => void;
	attachBoard?: ((ref: Extract<ContextMention, { kind: "Board" }>) => void) | null;
	attach: ((ref: Extract<ContextMention, { kind: "Passage" }>) => void) | null;
};

export const ActiveViews = createContext<{
	views: readonly ConversationPanel[];
	tab: WorkspaceTab | null;
	select: (tab: ViewTab | "files" | "notes") => void;
	documents?: DocumentSelection | undefined;
	files: { root: string | undefined; location: FileLocation; go: (location: FileLocation) => void };
} | null>(null);

function ResultCard({ view, tool }: { view: ToolView; tool: Tool }) {
	const t = useLabels();

	const workspace = useContext(ActiveViews);
	const tab: ViewTab = `view:${view.id}`;
	const showButton = workspace && view.pane && workspace.tab !== tab;
	if (!view.card && !showButton) return null;
	return (
		<div className="flex items-center gap-2 rounded-xl border border-border bg-card/50 px-3 py-1.5">
			{view.card && (
				<div className="min-w-0 flex-1">
					<ExtensionFrame
						entry={{ key: `tool/${view.id}`, name: view.name, html: view.card }}
						view="card"
						calls={[tool]}
					/>
				</div>
			)}
			{showButton && (
				<Button
					size="sm"
					variant="ghost"
					className="max-w-[50%] text-primary"
					onClick={() => workspace.select(tab)}
				>
					<span className="truncate">{t("Open {title}", { title: view.name })}</span>
				</Button>
			)}
		</div>
	);
}

function hostView(view: ToolView): ConversationPanel {
	const { id, name, tool, pane } = view;
	return {
		id,
		name,
		title: name,
		tools: [tool],
		command: `view-${id}`,
		card: (call) => ({ after: <ResultCard view={view} tool={call} /> }),
		...(pane && {
			pane: (calls) => (
				<div className="flex min-h-0 flex-1 flex-col p-4">
					<ExtensionFrame entry={{ key: `tool/${id}`, name, html: pane }} view="session" calls={calls} />
				</div>
			),
		}),
	};
}

export function useConversationViews() {
	const t = useLabels();
	const { toolViews, disabled } = useUiExtensions();
	return useMemo(
		() =>
			[changesView(t), ...(toolViews ?? []).map(hostView)].map((view) => {
				const key = `tool/${view.id}`;
				return { ...view, key, enabled: !disabled.includes(key) };
			}),
		[toolViews, disabled, t],
	);
}

export function useSessionViews(detail: ChannelDetail | undefined) {
	const views = useConversationViews();
	const active = useMemo(() => views.filter((view) => view.enabled), [views]);
	const messages = detail?.messages;
	const live = detail?.streaming.active ? detail.streaming.toolCalls : undefined;
	const assistantEntryId = detail?.streaming.assistantEntryId;
	const saved = useMemo(() => savedPanes(active, messages ?? []), [active, messages]);
	const panes = useMemo(() => visiblePanes(saved, live, assistantEntryId), [saved, live, assistantEntryId]);
	return { active, panes };
}
