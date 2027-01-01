import { useShortcuts } from "@/lib/use-shortcuts";
import type { OpeningPanel } from "./project-view";
import type { PreviewFile } from "../../attachments/web/document-preview";
import { isModalOpen } from "@/lib/use-viewport";
import { channelPath, channelSettingsPath, type Navigate } from "@/lib/workspace-routes";
import type { ChannelDetail } from "@tome/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeToolStarts } from "@/lib/server-events";

import { isComputerTab, type ComputerTab, type WorkspaceTab } from "./panel-layout";

function tabForTool(name: string): ComputerTab | null {
	if (name.startsWith("computer_")) return "screen";
	return null;
}

export function useWorkspaceView(
	channelId: string,
	streaming: ChannelDetail["streaming"] | undefined,
	navigate: Navigate,
	settingsOpen: boolean,
	enabled: boolean,
	openingPanel: OpeningPanel | null,
	onOpen?: () => void,
) {
	const shortcuts = useShortcuts();
	const [preview, setPreview] = useState<PreviewFile | null>(null);
	const [focus, setFocus] = useState<"chat" | "pane" | null>(null);
	const [panel, setTab] = useState<WorkspaceTab | null>();
	const automatic = !settingsOpen && panel === undefined && openingPanel !== null;
	const mountedTab = settingsOpen ? "settings" : panel === undefined ? openingPanel : panel;
	const chatOnly = !settingsOpen && focus === "chat";
	const tab = chatOnly ? null : mountedTab;
	useEffect(() => {
		if (!mountedTab) setFocus(null);
	}, [mountedTab]);
	const lastTab = useRef<ComputerTab>("activity");
	const previewDismissed = useRef(false);
	const manualRun = useRef<string | null>(null);
	const lastStart = useRef<{ run: string; call: string } | null>(null);
	const follow = useCallback(
		(run: string, call: string, name: string) => {
			if (!enabled || automatic || chatOnly) return;
			const target = tabForTool(name);
			if (
				!target ||
				manualRun.current === run ||
				(lastStart.current?.run === run && lastStart.current.call === call)
			)
				return;
			lastStart.current = { run, call };
			lastTab.current = target;
			if (window.innerWidth < 768 || isModalOpen()) return;
			setTab((current) => (current && !isComputerTab(current) ? current : target));
			onOpen?.();
		},
		[onOpen, enabled, automatic, chatOnly],
	);
	useEffect(
		() =>
			subscribeToolStarts((event) => {
				if (event.channelId === channelId) follow(event.runId, event.toolCall.id, event.toolCall.name);
			}),
		[channelId, follow],
	);
	useEffect(() => {
		if (!streaming?.active || !streaming.runId) return;
		const running = streaming.toolCalls.findLast(
			(call) => call.executionStarted && call.status === "running" && tabForTool(call.name),
		);
		if (running) follow(streaming.runId, running.id, running.name);
	}, [streaming, follow]);
	const showDraft = useCallback(() => {
		if (automatic || window.innerWidth < 768 || previewDismissed.current || isModalOpen()) return;
		setTab((current) => current ?? "preview");
	}, [automatic]);
	useEffect(() => {
		if (streaming?.runId) previewDismissed.current = false;
	}, [streaming?.runId]);
	const select = useCallback(
		(next: WorkspaceTab | null) => {
			setFocus((focus) => (focus === "chat" ? null : focus));
			if (next === null) setPreview(null);
			previewDismissed.current = true;
			manualRun.current = streaming?.runId ?? lastStart.current?.run ?? null;
			if (next === "settings") navigate(channelSettingsPath(channelId));
			else {
				if (settingsOpen) navigate(channelPath(channelId));
				setTab(next);
			}
			if (next) {
				if (isComputerTab(next)) lastTab.current = next;
				onOpen?.();
			}
		},
		[onOpen, streaming?.runId, navigate, settingsOpen, channelId],
	);
	useEffect(() => {
		if (!enabled) return;
		const toggle = (event: KeyboardEvent) => {
			if (!shortcuts.matches("terminal", event) || document.querySelector('[role="dialog"]')) return;
			event.preventDefault();
			select(tab === "terminal" ? null : "terminal");
		};
		window.addEventListener("keydown", toggle);
		return () => window.removeEventListener("keydown", toggle);
	}, [shortcuts, enabled, tab, select]);
	const openDocument = useCallback(
		(file: PreviewFile | null) => {
			setPreview(file);
			select("preview");
		},
		[select],
	);
	const computerOpen = Boolean(tab && isComputerTab(tab));
	return {
		automatic,
		expanded: focus === "pane",
		setExpanded: (value: boolean) => setFocus(value ? "pane" : null),
		chatOnly,
		toggleChat: () => setFocus(chatOnly ? null : "chat"),
		mountedTab,
		tab,
		select,
		preview,
		openDocument,
		showDraft,
		computerOpen,
		toggle: () => select(computerOpen ? null : lastTab.current),
	};
}
