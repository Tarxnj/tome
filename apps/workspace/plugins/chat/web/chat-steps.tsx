import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { useLabels } from "@/lib/language";
import { Button } from "@/components/ui/primitives";
import type { ChannelDetail } from "@tome/shared";
import { useCallback, useLayoutEffect, useState } from "react";
import { ToolGroup } from "../../tools/web/tool-steps";
import { lastTurnMessage } from "../latest-reply";
import { useChatActivity } from "../../appearance/web/theme";
import { useLiveTools } from "./live-reply";
import { CompactionSummary } from "./compaction";
import { ReasoningSummary, RetryStatus } from "./reasoning-summary";

import type { useReplySteps } from "./reply-steps";

export default function ChatSteps({
	detail,
	history,
	loadEarlier,
	reading,
	review,
}: {
	detail: ChannelDetail;
	history: ReturnType<typeof useReplySteps>;
	loadEarlier: () => Promise<void>;
	reading: { current: boolean };
	review: () => void;
}) {
	const t = useLabels();
	const { summaries, expanded } = useChatActivity();
	const expand = expanded ? "all" : "active";
	const { messages, streaming, channel } = detail;
	const { turns, turn, current, select } = history;
	const active = current && (channel.busy || streaming.active);
	const last = lastTurnMessage(messages);
	const { liveTools, hiddenCalls } = useLiveTools(last, streaming);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(false);
	useLayoutEffect(() => {
		reading.current = true;
		return () => {
			reading.current = false;
		};
	}, [reading]);
	const followSteps = useCallback(
		(node: HTMLOListElement | null) => {
			const frame = node?.parentElement;
			if (!node || !frame || !current) return;
			let following = true;
			const align = () => {
				if (following && !node.querySelector("details[open]:focus-within,button[aria-expanded=true]:focus"))
					frame.scrollTop = frame.scrollHeight;
			};
			const scrolled = () => {
				following = frame.scrollHeight - frame.scrollTop - frame.clientHeight < 2;
			};
			align();
			frame.addEventListener("scroll", scrolled);
			const observer = new ResizeObserver(align);
			observer.observe(node);
			observer.observe(frame);
			return () => {
				frame.removeEventListener("scroll", scrolled);
				observer.disconnect();
			};
		},
		[current],
	);
	const earlier = async () => {
		setError(false);
		setLoading(true);
		try {
			await loadEarlier();
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	};
	const live = active && (liveTools.length > 0 || streaming.thinking || streaming.thinkingActive);
	const events = turn?.events.map((message) => {
		const tools =
			active && message === last && hiddenCalls
				? message.toolCalls?.filter((tool) => !hiddenCalls.has(tool.id))
				: message.toolCalls;
		const summary =
			active && message === last && message.thinking === streaming.thinking ? undefined : message.thinking;
		if (message.role === "assistant" && !message.isCompaction && !message.errorMessage && !summary && !tools?.length)
			return null;
		return (
			<li key={message.id} className="space-y-1.5">
				{message.role === "user" && (
					<p className="line-clamp-3 text-sm font-medium">
						{message.content || message.skillTitle || message.attachments?.[0]?.filename || t("Message")}
					</p>
				)}
				{message.isCompaction && <CompactionSummary text={message.content} />}
				{summary && <ReasoningSummary summary={summary} defaultOpen={summaries} />}
				{!!tools?.length && (
					<>
						{message.content && <p className="text-sm text-muted-foreground">{message.content}</p>}
						<ToolGroup tools={tools} expand={expand} />
					</>
				)}
				{message.errorMessage && <p className="text-sm text-destructive">{message.errorMessage}</p>}
			</li>
		);
	});
	return (
		<section aria-label={t("Conversation steps")} className="flex flex-col min-w-0 min-h-0 flex-1">
			<header className="flex flex-wrap gap-2 items-center border-b border-border/70 px-3 py-2">
				<select
					aria-label={t("Steps for reply")}
					className="min-w-0 flex-1 max-w-full cursor-pointer rounded-lg bg-secondary px-2 py-2 text-[13px] text-ellipsis"
					value={current ? "" : turn?.id}
					onChange={(e) => select(e.currentTarget.value)}
				>
					<option value="">{t("Latest reply")}</option>
					{turns
						.slice(0, -1)
						.reverse()
						.map((group) => (
							<option key={group.id} value={group.id}>
								{group.label || t("Earlier reply")}
							</option>
						))}
				</select>
				<WorkspaceOutlet slot="Steps" value={{ channelId: channel.id, replyId: turn?.id ?? null, active }} />
				{detail.earlierThrough !== undefined && (
					<Button type="button" size="sm" variant="ghost" onClick={earlier} disabled={loading}>
						{loading
							? t("Loading earlier messages…")
							: error
								? t("Try loading earlier messages again")
								: t("Load earlier steps")}
					</Button>
				)}
			</header>
			<div
				key={turn?.events[0]?.id ?? turn?.id}
				className="min-h-0 flex-1 overflow-auto overscroll-contain [overflow-anchor:none]"
			>
				<ol
					ref={followSteps}
					className="chat-steps mx-5 my-4 space-y-4 border-l border-border pl-4 text-sm [overflow-wrap:anywhere]"
				>
					{events}
					{live && (
						<li className="space-y-2" aria-current="step">
							<ReasoningSummary summary={streaming.thinking} active={!!streaming.thinkingActive} defaultOpen />
							{!!liveTools.length && <ToolGroup tools={liveTools} expand={expand} />}
						</li>
					)}
					{active ? (
						<li className="text-in-progress" aria-current={live ? undefined : "step"}>
							{detail.pendingApprovals.length > 0 ? (
								<Button type="button" size="sm" variant="outline" onClick={review}>
									{t("Review in chat")}
								</Button>
							) : streaming.retry ? (
								<RetryStatus retryAt={streaming.retry.retryAt} />
							) : (
								<span role="status">
									{detail.compaction?.mode === "blocking"
										? t("Compacting context…")
										: streaming.text
											? t("Writing reply…")
											: t("Working…")}
								</span>
							)}
						</li>
					) : (
						!turn?.events.some((event) => event.role === "assistant") && (
							<li className="text-muted-foreground">{t("No steps to show.")}</li>
						)
					)}
				</ol>
			</div>
		</section>
	);
}
