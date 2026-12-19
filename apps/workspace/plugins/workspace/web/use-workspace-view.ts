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
	onOpen?: () => void,
	enabled = true,
) {
	const [tab, setTab] = useState<WorkspaceTab | null>(null);
	const lastTab = useRef<ComputerTab>("activity");
	const previewDismissed = useRef(false);
	const manualRun = useRef<string | null>(null);
	const lastStart = useRef<{ run: string; call: string } | null>(null);
	const follow = useCallback(
		(run: string, call: string, name: string) => {
			if (!enabled) return;
			const target = tabForTool(name);
			if (
				!target ||
				manualRun.current === run ||
				(lastStart.current?.run === run && lastStart.current.call === call)
			)
				return;
			lastStart.current = { run, call };
			lastTab.current = target;
			if (window.innerWidth < 768) return;
			setTab((current) => (current && !isComputerTab(current) ? current : target));
			onOpen?.();
		},
		[onOpen, enabled],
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
		if (window.innerWidth < 768 || previewDismissed.current) return;
		setTab((current) => current ?? "preview");
	}, []);
	useEffect(() => {
		if (streaming?.runId) previewDismissed.current = false;
	}, [streaming?.runId]);
	const select = useCallback(
		(next: WorkspaceTab | null) => {
			previewDismissed.current = true;
			manualRun.current = streaming?.runId ?? lastStart.current?.run ?? null;
			setTab(next);
			if (next) {
				if (isComputerTab(next)) lastTab.current = next;
				onOpen?.();
			}
		},
		[onOpen, streaming?.runId],
	);
	useEffect(() => {
		if (!enabled) return;
		const toggle = (event: KeyboardEvent) => {
			if (
				!event.ctrlKey ||
				event.key !== "`" ||
				event.altKey ||
				event.metaKey ||
				event.repeat ||
				event.defaultPrevented ||
				document.querySelector('[role="dialog"]')
			)
				return;
			event.preventDefault();
			select(tab === "terminal" ? null : "terminal");
		};
		window.addEventListener("keydown", toggle);
		return () => window.removeEventListener("keydown", toggle);
	}, [enabled, tab, select]);
	const computerOpen = Boolean(tab && isComputerTab(tab));
	return { tab, select, showDraft, computerOpen, toggle: () => select(computerOpen ? null : lastTab.current) };
}
