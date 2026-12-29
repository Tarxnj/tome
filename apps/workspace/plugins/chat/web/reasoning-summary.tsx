import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { FormattedReply } from "./formatted-reply";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { lazy, memo, useEffect, useState } from "react";

const Markdown = lazy(async () => ({ default: (await import("streamdown")).Streamdown }));
const summaryElements = [
	"p",
	"br",
	"strong",
	"em",
	"del",
	"code",
	"ul",
	"ol",
	"li",
	"blockquote",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
];

function SummaryFallback({ text }: { text: string }) {
	// Keep headline-only summaries readable while the formatter loads.
	return <span className="whitespace-pre-wrap">{text.replace(/^\*\*([^*\r\n]+)\*\*[ \t]*$/gm, "$1")}</span>;
}

export const SummaryText = memo(function SummaryText({ text, live = false }: { text: string; live?: boolean }) {
	return (
		<FormattedReply plain={<SummaryFallback text={text} />}>
			<Markdown
				className="space-y-1 [&_p]:whitespace-pre-line [&_strong]:font-medium [&_strong]:text-foreground/90 [&_:is(h1,h2,h3,h4,h5,h6)]:text-sm [&_:is(h1,h2,h3,h4,h5,h6)]:font-medium [&_:is(h1,h2,h3,h4,h5,h6)]:text-foreground"
				mode={live ? "streaming" : "static"}
				skipHtml
				rehypePlugins={[]}
				allowedElements={summaryElements}
				unwrapDisallowed
				components={{
					strong: ({ children }) => <strong>{children}</strong>,
					code: ({ children }) => <code className="font-mono text-[0.9em]">{children}</code>,
				}}
			>
				{text}
			</Markdown>
		</FormattedReply>
	);
});

export function elapsed(seconds: number, t: ReturnType<typeof useLabels>) {
	return seconds < 60
		? t("{seconds}s", { seconds })
		: t("{minutes}m {seconds}s", { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
}

function useElapsedSeconds(active: boolean) {
	const [seconds, setSeconds] = useState(0);
	useEffect(() => {
		if (!active) return;
		const start = performance.now();
		setSeconds(0);
		const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
		return () => clearInterval(timer);
	}, [active]);
	return seconds;
}

function secondsToRetry(retryAt: number) {
	return Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
}

export function RetryStatus({ retryAt }: { retryAt: number }) {
	const t = useLabels();
	const [seconds, setSeconds] = useState(() => secondsToRetry(retryAt));
	useEffect(() => {
		const timer = setInterval(() => {
			const remaining = secondsToRetry(retryAt);
			setSeconds(remaining);
			if (!remaining) clearInterval(timer);
		}, 1000);
		return () => clearInterval(timer);
	}, [retryAt]);
	return (
		<span role="timer" aria-label={t("Waiting to retry")} className="tabular-nums text-sm text-muted-foreground">
			{seconds ? t("Retrying in {time}", { time: elapsed(seconds, t) }) : t("Retrying…")}
		</span>
	);
}

export function WaitingForReply() {
	return <ReplyStatus seconds={useElapsedSeconds(true)} phase="waiting" />;
}

export type ReplyStatusProps = { seconds: number; phase: "waiting" | "thinking" | "summary" | "finished" };
const ReplyStatus = workspaceControl("ReplyStatus", StandardReplyStatus);

function StandardReplyStatus({ seconds, phase }: ReplyStatusProps) {
	const t = useLabels();

	if (phase === "finished") return <span>{t("Reasoning summary")}</span>;
	const waiting = phase === "waiting";
	return (
		<span className="inline-flex flex-wrap items-baseline gap-x-2 text-sm">
			<span role="status" className="tool-line-running text-foreground/95">
				{waiting ? t("Working…") : t("Thinking…")}
			</span>
			{seconds > 0 && (
				<span
					className="font-normal tabular-nums text-muted-foreground"
					role="timer"
					aria-label={waiting ? t("Response wait") : t("Thinking time")}
				>
					{elapsed(seconds, t)}
				</span>
			)}
			{phase === "thinking" && seconds >= 5 && (
				<span className="font-normal text-muted-foreground">{t("Waiting for summary")}</span>
			)}
			{waiting && seconds >= 15 && (
				<span className="font-normal text-muted-foreground">{t("Waiting for a reply")}</span>
			)}
		</span>
	);
}

export function ReasoningSummary({
	summary,
	active,
	defaultOpen = false,
}: {
	summary: string;
	active?: boolean;
	defaultOpen?: boolean;
}) {
	const [expanded, setExpanded] = useState(defaultOpen);
	const hasSummary = Boolean(summary.trim());
	const seconds = useElapsedSeconds(!!active);
	const status = active && <ReplyStatus seconds={seconds} phase={hasSummary ? "summary" : "thinking"} />;
	if (!hasSummary) return status && <div className="flex min-h-7 items-center">{status}</div>;
	return (
		<details
			className="tool-line activity-line reasoning-summary min-w-0 text-muted-foreground"
			open={expanded}
			onToggle={(event) => setExpanded(event.currentTarget.open)}
		>
			<summary className="w-fit max-w-full">
				{status || <ReplyStatus seconds={0} phase="finished" />}
				<HugeiconsIcon
					icon={ArrowRight01Icon}
					size={13}
					className="tool-line-chevron shrink-0 transition-transform motion-reduce:transition-none"
				/>
			</summary>
			<div className="mt-1 pb-1 text-sm leading-relaxed [overflow-wrap:anywhere]">
				{expanded && <SummaryText text={summary} live={!!active} />}
			</div>
		</details>
	);
}
