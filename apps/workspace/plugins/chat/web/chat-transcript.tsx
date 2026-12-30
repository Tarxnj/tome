import { WorkspaceView } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { AssistantReply, ReplyStream } from "./reply-stream";
import { lastTurnMessage } from "../latest-reply";
import { useLiveTools } from "./live-reply";
import { useChatActivity } from "../../appearance/web/theme";
import { renderHistory } from "./turn-activity";
import { ArrowDown02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { AnswerMemory, createAnswerMemory } from "./answers/answer-memory";
import { ReasoningSummary, RetryStatus, WaitingForReply } from "./reasoning-summary";
import type { Agent, ChannelDetail, SubagentRunSummary, TranscriptMessage } from "@tome/shared";
import {
	type ReactNode,
	type Ref,
	useCallback,
	useEffectEvent,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ToolGroup } from "../../tools/web/tool-steps";
import { cn } from "@/lib/class-names";
import { Button } from "@/components/ui/primitives";
import { type MessageActions, type MessageEdit, SavedMessage } from "./saved-message";

// Keep the failed draft, but show a single actionable error at the end of a turn.
function hasLaterAttempt(messages: readonly TranscriptMessage[], index: number, active: boolean) {
	for (let next = index + 1; next < messages.length; next++) {
		const message = messages[next];
		if (message && !message.isCompaction) return message.role === "assistant";
	}
	return active;
}

function useMessageAction<A extends unknown[], R>(action: ((...args: A) => R) | undefined) {
	const latest = useRef(action);
	useLayoutEffect(() => {
		latest.current = action;
	}, [action]);
	const invoke = useCallback((...args: A) => latest.current?.(...args), []);
	return action ? invoke : undefined;
}

// Keep the bottom reachable when the input or jump button changes the viewport.
// A browser clamp followed by a new row in the same frame looks like a scroll up.
function preserveScrollRange(list: HTMLElement, column: HTMLElement) {
	const distance = Math.max(0, column.offsetHeight - list.clientHeight);
	list.style.gridTemplateRows = `minmax(calc(100% + ${distance}px), max-content)`;
}

export function ChatTranscript({
	opening = false,
	highlightLast = false,
	compactSpacing,
	agent,
	messages,
	pendingCount,
	subagents = [],
	streaming,
	onReadingHistory,
	followLatest,
	replyNotice,
	onLoadEarlier,
	onQuickPrompt,
	onRetry: retry,
	onQuote: quote,
	onShowSteps: showSteps,
	stepAnswers,
	onRegenerate: regenerate,
	onEditAndFork: editAndFork,
	onForkFromEntry: forkFromEntry,
}: MessageActions & {
	opening?: boolean;
	highlightLast?: boolean;
	compactSpacing: boolean;
	agent: Agent;
	messages: TranscriptMessage[];
	pendingCount: number;
	stepAnswers?: ReadonlySet<string>;
	subagents?: SubagentRunSummary[];
	streaming: ChannelDetail["streaming"];

	onReadingHistory?: (reading: boolean) => void;
	followLatest?: Ref<() => void>;
	replyNotice?: ReactNode;
	onLoadEarlier?: () => Promise<void>;

	onQuickPrompt?: (text: string) => void;
}) {
	const t = useLabels();
	const { compact, summaries, expanded } = useChatActivity();

	const onRetry = useMessageAction(retry);
	const onShowSteps = useMessageAction(showSteps);
	const onQuote = useMessageAction(quote);
	const onRegenerate = useMessageAction(regenerate);
	const onEditAndFork = useMessageAction(editAndFork);
	const onForkFromEntry = useMessageAction(forkFromEntry);
	const [answers] = useState(createAnswerMemory);
	const [edit, setEdit] = useState<MessageEdit>(null);
	const scrollerRef = useRef<HTMLElement>(null);
	const endRef = useRef<HTMLDivElement>(null);
	const position = useRef<"latest" | "history" | "detail">(highlightLast ? "history" : "latest");
	const match = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		const row = match.current;
		if (!row) return;
		row.focus({ preventScroll: true });
		row.scrollIntoView({ block: "start" });
	}, []);
	const [showJump, setShowJump] = useState(false);
	const lastTop = useRef(0);
	const pageSize = 80;
	const [firstShown, setFirstShown] = useState<number>();
	useLayoutEffect(() => {
		onReadingHistory?.(firstShown !== undefined);
	}, [firstShown, onReadingHistory]);
	const latestPage = Math.max(0, messages.length - pageSize);
	const start = Math.min(firstShown ?? latestPage, latestPage);
	const [historyState, setHistoryState] = useState<"idle" | "loading" | "failed">("idle");
	const anchor = useRef<{ row: HTMLElement; top: number; id: string | undefined } | null>(null);
	const isEmpty =
		!replyNotice &&
		!onLoadEarlier &&
		messages.length === 0 &&
		!streaming.active &&
		!streaming.text &&
		subagents.length === 0;
	const follow = useCallback(() => {
		const list = scrollerRef.current;
		if (!list || isEmpty) return;
		anchor.current = null;
		position.current = "latest";
		const column = list.firstElementChild;
		if (column instanceof HTMLElement) preserveScrollRange(list, column);
		// Cancel any Page Up animation before following the next reply.
		list.scrollBy({ top: 0, behavior: "smooth" });
		list.scrollTop = list.scrollHeight;
		lastTop.current = list.scrollTop;
		setFirstShown(undefined);
		setShowJump(false);
	}, [isEmpty]);
	useImperativeHandle(followLatest, () => follow, [follow]);
	const firstId = messages[start]?.id;
	async function showEarlier() {
		const list = scrollerRef.current;
		if (!list || historyState === "loading") return;
		position.current = "history";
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
			lastTop.current = list.scrollTop;
			anchor.current = null;
		}
	}, [firstId]);

	// Allow roughly four lines when scrolling back down. Even a small move up
	// must pause following so the next streamed line cannot interrupt the gesture.
	const resumeDistance = 96;
	const handleScroll = () => {
		const el = scrollerRef.current;
		if (!el) return;
		const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
		const atEnd = gap <= 1 || (el.scrollTop > lastTop.current && gap < resumeDistance);
		// Growing content can create a gap while our own scroll event is still queued.
		if (!atEnd && position.current === "latest" && el.scrollTop >= lastTop.current - 1) return;
		lastTop.current = el.scrollTop;
		position.current = atEnd ? "latest" : "history";
		setFirstShown(atEnd ? undefined : start);
		setShowJump(!atEnd);
	};

	function inspectDetail() {
		if (position.current === "latest") position.current = "detail";
		setFirstShown(start);
	}
	const holdPage = useEffectEvent(() => setFirstShown(start));
	useLayoutEffect(() => {
		const list = scrollerRef.current;
		if (!list) return;
		// An opening prompt has no latest message. Keep it readable when the keyboard opens.
		if (isEmpty) {
			list.style.removeProperty("grid-template-rows");
			list.scrollTop = 0;
			lastTop.current = 0;
			position.current = "latest";
			anchor.current = null;
			setFirstShown(undefined);
			setShowJump(false);
			return;
		}
		const column = list.firstElementChild;
		if (!(column instanceof HTMLElement)) return;
		const align = () => {
			if (!list.clientHeight) return;
			preserveScrollRange(list, column);
			const range = list.scrollHeight - list.clientHeight;
			// Resizing and scrolling can happen in either order in the same frame.
			const gap = range - list.scrollTop;
			if (list.scrollTop < lastTop.current - 1 && gap > 1) {
				position.current = "history";
				holdPage();
			}
			if (
				position.current !== "latest" &&
				!highlightLast &&
				!anchor.current &&
				(gap <= 1 || (position.current === "detail" && gap < resumeDistance)) &&
				!list.querySelector("details[open]")
			) {
				position.current = "latest";
				setFirstShown(undefined);
			}
			if (position.current === "latest" && gap > 1) list.scrollTop = range;
			lastTop.current = list.scrollTop;
			setShowJump(position.current === "detail" ? gap >= resumeDistance : range - lastTop.current > 1);
		};
		align();
		let frame = 0;
		let height = list.clientHeight;
		let content = column.offsetHeight;
		const resize = new ResizeObserver((entries) => {
			for (const entry of entries) {
				if (entry.target === list) height = entry.contentRect.height;
				else content = entry.borderBoxSize[0]?.blockSize ?? column.offsetHeight;
			}
			// Follow growth before paint. Reading layout while a streamed row shrinks can
			// force another resize in the same frame, so leave it to the alignment pass.
			if (
				position.current === "latest" &&
				height &&
				content - height > lastTop.current + 1 &&
				list.scrollTop >= lastTop.current - 1
			) {
				// Keep this new position reachable if another row collapses before align runs.
				preserveScrollRange(list, column);
				list.scrollTop = list.scrollHeight;
				lastTop.current = list.scrollTop;
			}
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(align);
		});
		resize.observe(list);
		resize.observe(column, { box: "border-box" });
		// The transcript may still fit the viewport after a detail closes, with no scroll or resize.
		list.addEventListener("toggle", align, true);
		return () => {
			list.removeEventListener("toggle", align, true);
			cancelAnimationFrame(frame);
			resize.disconnect();
		};
	}, [highlightLast, isEmpty]);

	const latest = lastTurnMessage(messages);

	const saved = !streaming.text && latest?.role === "assistant" && !latest.errorMessage ? latest : undefined;
	const { hiddenCalls, liveTools } = useLiveTools(latest, streaming);

	const busy = streaming.active || !!edit?.saving;
	const history = useMemo(
		() =>
			renderHistory(messages, start, compact, (msg, index) => {
				const row =
					msg.errorMessage && hasLaterAttempt(messages, index, streaming.active) ? (
						<details
							key={msg.id}
							data-message=""
							className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]"
						>
							<summary className="w-fit cursor-pointer py-1 hover:text-foreground pointer-coarse:py-2.5">
								{t("Previous attempt")}
							</summary>
							{msg.content && <p className="whitespace-pre-wrap py-1">{msg.content}</p>}
							<p className="max-h-40 overflow-auto">{msg.errorMessage}</p>
						</details>
					) : (
						<SavedMessage
							key={msg.id}
							previousId={messages[index - 1]?.id ?? ""}
							msg={msg}
							showSummary={summaries}
							expandTools={expanded}
							index={index}
							busy={busy}
							hiddenCalls={msg === latest ? hiddenCalls : undefined}
							latest={msg === saved}
							edit={edit?.id === msg.id ? edit : null}
							setEdit={setEdit}
							{...(onRetry && { onRetry })}
							{...(onShowSteps && stepAnswers?.has(msg.id) && { onShowSteps })}
							{...(!msg.isImported && onEditAndFork && { onEditAndFork })}
							{...(onQuote && { onQuote })}
							{...(!msg.isImported && onRegenerate && { onRegenerate })}
							{...(onForkFromEntry && { onForkFromEntry })}
						/>
					);
				return highlightLast && index === messages.length - 1 ? (
					<section
						key={msg.id}
						ref={match}
						aria-label={t("Search match")}
						tabIndex={-1}
						className="rounded-xl bg-in-progress/5 p-2 ring-1 ring-in-progress/40 outline-none scroll-mt-6"
					>
						{row}
					</section>
				) : (
					row
				);
			}),
		[
			t,
			messages,
			compact,
			summaries,
			expanded,
			start,
			highlightLast,
			streaming.active,
			busy,
			latest,
			saved,
			hiddenCalls,
			edit,
			onRetry,
			onShowSteps,
			stepAnswers,
			onEditAndFork,
			onQuote,
			onRegenerate,
			onForkFromEntry,
		],
	);

	return (
		<div className="relative flex flex-col min-h-[min(4rem,12dvh)] flex-1">
			<section
				aria-label={t("Conversation history")}
				onFocusCapture={(event) => {
					if (event.target.closest(".answer-panel")) inspectDetail();
				}}
				className={cn(
					"grid min-h-0 flex-1 grid-cols-1 items-start overflow-y-auto [overflow-anchor:none]",
					isEmpty ? "[align-content:safe_center]" : "content-start",
				)}
				onClickCapture={(event) => {
					if (
						event.target instanceof Element &&
						event.target.closest("details:not([open]) > summary, .answer-panel input, .answer-panel button")
					)
						inspectDetail();
				}}
				onScroll={isEmpty ? undefined : handleScroll}
				ref={scrollerRef}
			>
				<div
					className={cn("thread-width", compactSpacing ? "py-3 space-y-1" : "pt-7 pb-3 space-y-2.5")}
					data-transcript-column=""
				>
					{isEmpty && (
						<div className="flex flex-col items-center text-center">
							<h2 className="text-[1.65rem] font-medium tracking-[-0.035em] text-balance sm:text-[2rem]">
								{t("What should we work on?")}
							</h2>
							{onQuickPrompt && (
								<div className="mt-6 flex flex-wrap justify-center gap-2 max-w-xl">
									{[
										...(agent.enabledTools.includes("read") &&
										(agent.enabledTools.includes("ls") || agent.enabledTools.includes("find"))
											? [t("Summarize this folder")]
											: []),
										...(agent.enabledTools.includes("computer_navigate") &&
										["computer_read", "computer_snapshot", "computer_screenshot"].some((name) =>
											agent.enabledTools.includes(name),
										)
											? [t("Summarize a web page")]
											: []),
										t("Help me plan my priorities for today"),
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
									? t("Loading earlier messages…")
									: historyState === "failed"
										? t("Try loading earlier messages again")
										: onLoadEarlier
											? t("Show earlier messages")
											: t("Show earlier messages ({count})", { count: start })}
							</Button>
						</div>
					)}
					<AnswerMemory.Provider value={answers}>
						<ReplyStream text={streaming.text || saved?.content || ""} opening={opening}>
							{history}
							{replyNotice}
							{(streaming.active || streaming.text) && (
								<div className="space-y-2.5">
									<ReasoningSummary
										key={streaming.runId}
										summary={streaming.thinking}
										active={streaming.thinkingActive ?? false}
										defaultOpen
									/>
									{liveTools.length > 0 && <ToolGroup tools={liveTools} expand={expanded ? "all" : "auto"} />}

									{streaming.text ? (
										<AssistantReply turn={latest?.id ?? ""} content={streaming.text} stage="live" />
									) : (
										streaming.toolCalls.length === 0 &&
										!streaming.thinkingActive &&
										!streaming.thinking &&
										pendingCount === 0 && (
											<WorkspaceView slot="Spinner" value={{ retrying: !!streaming.retry }}>
												<div className="flex min-h-7 items-center">
													{streaming.retry ? (
														<RetryStatus
															key={streaming.retry.retryAt}
															retryAt={streaming.retry.retryAt}
														/>
													) : (
														<WaitingForReply key={streaming.runId} />
													)}
												</div>
											</WorkspaceView>
										)
									)}
								</div>
							)}
						</ReplyStream>
					</AnswerMemory.Provider>
					<div ref={endRef} tabIndex={-1} className="h-2">
						<span className="sr-only">{t("End of conversation")}</span>
					</div>
				</div>
			</section>
			{showJump && !highlightLast && (
				<button
					className="grid size-[44px] shrink-0 cursor-pointer self-center place-items-center rounded-full border border-border bg-card text-foreground shadow-md hover:bg-secondary md:size-[36px]"
					type="button"
					aria-label={t("Jump to latest")}
					title={t("Jump to latest")}
					onClick={() => {
						follow();
						endRef.current?.focus({ preventScroll: true });
					}}
				>
					<HugeiconsIcon icon={ArrowDown02Icon} size={18} />
				</button>
			)}
		</div>
	);
}
