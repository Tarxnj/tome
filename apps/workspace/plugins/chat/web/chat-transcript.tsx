import { ReasoningSummary } from "./reasoning-summary";
import type { Agent, ChannelDetail, SubagentRunSummary, TranscriptMessage } from "@tome/shared";
import { useWorkspace } from "@/extensions/workspace-context";
import { useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { ToolGroup } from "../../tools/web/tool-steps";
import { cn } from "@/lib/class-names";
import { Button } from "@/components/ui/primitives";
import { type MessageActions, type MessageEdit, MessageContent, MessageMarkdown, SavedMessage } from "./saved-message";

function useMessageAction<A extends unknown[], R>(action: ((...args: A) => R) | undefined) {
	const latest = useRef(action);
	useLayoutEffect(() => {
		latest.current = action;
	}, [action]);
	const invoke = useCallback((...args: A) => latest.current?.(...args), []);
	return action ? invoke : undefined;
}

export function ChatTranscript({
	compactSpacing,
	agent,
	messages,
	pendingCount,
	subagents = [],
	streaming,

	onLoadEarlier,
	onQuickPrompt,
	onRetry: retry,
	onRegenerate: regenerate,
	onEditAndFork: editAndFork,
	onForkFromEntry: forkFromEntry,
}: MessageActions & {
	compactSpacing: boolean;
	agent: Agent;
	messages: TranscriptMessage[];
	pendingCount: number;
	subagents?: SubagentRunSummary[];
	streaming: ChannelDetail["streaming"];

	onLoadEarlier?: () => Promise<void>;
	onOpenChannel?: (channelId: string) => void;

	onQuickPrompt?: (text: string) => void;
}) {
	const { Message = MessageContent, Spinner = MessageContent } = useWorkspace();
	const onRetry = useMessageAction(retry);
	const onRegenerate = useMessageAction(regenerate);
	const onEditAndFork = useMessageAction(editAndFork);
	const onForkFromEntry = useMessageAction(forkFromEntry);
	const [edit, setEdit] = useState<MessageEdit>(null);
	const scrollerRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const lastHeight = useRef(0);
	const pageSize = 80;
	const [firstShown, setFirstShown] = useState<number>();
	const latestPage = Math.max(0, messages.length - pageSize);
	const start = Math.min(firstShown ?? latestPage, latestPage);
	const [historyState, setHistoryState] = useState<"idle" | "loading" | "failed">("idle");
	const anchor = useRef<{ row: HTMLElement; top: number; id: string | undefined } | null>(null);
	const firstId = messages[start]?.id;
	async function showEarlier() {
		const list = scrollerRef.current;
		if (!list || historyState === "loading") return;
		stickToBottom.current = false;
		const row = list.querySelector<HTMLElement>("[data-message]");
		if (row) anchor.current = { row, top: row.getBoundingClientRect().top + list.scrollTop, id: firstId };
		setFirstShown(Math.max(0, start - pageSize));
		if (start || !onLoadEarlier) return;
		setHistoryState("loading");
		try {
			await onLoadEarlier();
			setHistoryState("idle");
		} catch {
			anchor.current = null;
			setHistoryState("failed");
		}
	}
	useLayoutEffect(() => {
		const list = scrollerRef.current;
		const saved = anchor.current;
		if (list && saved && saved.id !== firstId) {
			if (saved.row.isConnected)
				list.scrollTop += saved.row.getBoundingClientRect().top + list.scrollTop - saved.top;
			lastHeight.current = list.scrollHeight;
			anchor.current = null;
		}
	}, [firstId]);

	const handleScroll = () => {
		const el = scrollerRef.current;
		if (!el) return;
		const range = el.scrollHeight - el.clientHeight;
		// A shrinking transcript can clamp scrollTop before ResizeObserver sees the new layout.
		if (range - el.scrollTop < 96) {
			stickToBottom.current = true;
			setFirstShown(undefined);
		} else if (el.scrollHeight === lastHeight.current) {
			stickToBottom.current = false;
			setFirstShown(start);
		}
	};

	useEffect(() => {
		const list = scrollerRef.current;
		if (!list) return;
		const resize = new ResizeObserver(() => {
			lastHeight.current = list.scrollHeight;
			if (lastHeight.current <= list.clientHeight && !list.querySelector("details[open]"))
				stickToBottom.current = true;
			if (stickToBottom.current) list.scrollTop = lastHeight.current;
		});
		resize.observe(list);
		if (list.firstElementChild) resize.observe(list.firstElementChild, { box: "border-box" });
		return () => resize.disconnect();
	}, []);

	const isEmpty = !onLoadEarlier && messages.length === 0 && !streaming.active && subagents.length === 0;

	const latest = messages.at(-1);

	const savedTools =
		streaming.toolCalls.length && latest?.toolCalls?.length
			? new Map(latest.toolCalls.map((call) => [call.id, call]))
			: undefined;
	const hiddenCalls = streaming.active && savedTools ? new Set(streaming.toolCalls.map((tool) => tool.id)) : undefined;
	const liveTools = streaming.toolCalls.map((live) => {
		const saved = savedTools?.get(live.id);
		return saved &&
			(saved.status === "done" ||
				saved.status === "denied" ||
				saved.status === "error" ||
				saved.status === "cancelled")
			? saved
			: live;
	});

	const busy = streaming.active;
	const history = useMemo(
		() =>
			messages
				.slice(start)
				.map((msg, offset) => (
					<SavedMessage
						key={msg.id}
						msg={msg}
						index={start + offset}
						busy={busy}
						hiddenCalls={msg === latest ? hiddenCalls : undefined}
						edit={edit?.id === msg.id ? edit : null}
						setEdit={setEdit}
						{...(onRetry && { onRetry })}
						{...(onEditAndFork && { onEditAndFork })}
						{...(onRegenerate && { onRegenerate })}
						{...(onForkFromEntry && { onForkFromEntry })}
					/>
				)),
		[messages, start, busy, latest, hiddenCalls, edit, onRetry, onEditAndFork, onRegenerate, onForkFromEntry],
	);

	return (
		<div
			className="min-h-0 flex-1 overflow-y-auto px-4 md:px-8 [overflow-anchor:none]"
			onClickCapture={(event) => {
				if (event.target instanceof Element && event.target.closest("details:not([open]) > summary")) {
					stickToBottom.current = false;
					setFirstShown(start);
				}
			}}
			onScroll={handleScroll}
			ref={scrollerRef}
		>
			<div
				className={cn(
					"mx-auto w-full max-w-[var(--reading-width)]",
					compactSpacing ? "py-3 space-y-2" : "py-5 space-y-4",
				)}
				data-transcript-column=""
			>
				{isEmpty && (
					<div className="flex flex-col items-center text-center py-[clamp(2rem,20dvh,14rem)]">
						<h2 className="text-[1.65rem] font-medium tracking-[-0.035em] text-balance sm:text-[2rem]">
							What should we work on?
						</h2>
						{onQuickPrompt && (
							<div className="mt-6 flex flex-wrap justify-center gap-2 max-w-xl">
								{[
									...(agent.enabledTools.includes("read") &&
									(agent.enabledTools.includes("ls") || agent.enabledTools.includes("find"))
										? ["Summarize this folder"]
										: []),
									...(agent.enabledTools.includes("computer_navigate") &&
									["computer_read", "computer_snapshot", "computer_screenshot"].some((name) =>
										agent.enabledTools.includes(name),
									)
										? ["Summarize a web page"]
										: []),
									"Help me plan my priorities for today",
								].map((prompt) => (
									<button
										className="rounded-lg border border-border bg-card/75 px-3.5 py-2 text-[13px] text-muted-foreground hover:border-ring/50 hover:text-foreground transition-colors cursor-pointer"
										key={prompt}
										onClick={() => onQuickPrompt(prompt)}
										type="button"
									>
										{prompt}
									</button>
								))}
							</div>
						)}
					</div>
				)}

				{(start > 0 || onLoadEarlier) && (
					<div className="flex justify-center" aria-live="polite">
						<Button
							variant="outline"
							size="sm"
							className="min-h-10"
							onClick={showEarlier}
							disabled={historyState === "loading"}
						>
							{historyState === "loading"
								? "Loading earlier messages…"
								: historyState === "failed"
									? "Try loading earlier messages again"
									: onLoadEarlier
										? "Show earlier messages"
										: `Show earlier messages (${start})`}
						</Button>
					</div>
				)}
				{history}
				{streaming.active && (
					<div className="space-y-2.5">
						<ReasoningSummary
							key={streaming.runId}
							summary={streaming.thinking}
							active={streaming.thinkingActive ?? false}
							live
						/>
						{liveTools.length > 0 && <ToolGroup tools={liveTools} />}

						{streaming.text ? (
							<Message author="assistant" text={streaming.text} streaming>
								<MessageMarkdown content={streaming.text} isAnimating />
							</Message>
						) : (
							streaming.toolCalls.length === 0 &&
							!streaming.thinkingActive &&
							!streaming.thinking &&
							pendingCount === 0 && (
								<Spinner>
									<div className="flex items-center gap-1.5 px-1 py-2 text-xs text-muted-foreground">
										<span role="status" className="tool-line-running text-[13px] font-medium">
											Working…
										</span>
									</div>
								</Spinner>
							)
						)}
					</div>
				)}

				<div className="h-4" />
			</div>
		</div>
	);
}
