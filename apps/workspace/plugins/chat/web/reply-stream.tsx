import { WorkspaceView } from "@/extensions/workspace-context";
import { createContext, lazy, type ReactNode, use, useLayoutEffect, useRef, useState } from "react";
import { FormattedReply } from "./formatted-reply";
import { AnswerTurn } from "./answers/answer-memory";
import { answerFence, plainReply } from "./answers/answer-fence";
import { AnswerDraft } from "./answer-draft";

const Prefix = createContext<string | undefined>(undefined);
const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function prefix(text: string, length: number) {
	if (length >= text.length) return text;
	const cluster = characters.segment(text).containing(length - 1);
	return cluster ? text.slice(0, cluster.index + cluster.segment.length) : text;
}

// Share one position across the live draft and the saved message. Pacing only affects
// what is drawn. The query cache, tool events and the next request never wait for it.
export function ReplyStream({ text, opening, children }: { text: string; opening: boolean; children: ReactNode }) {
	const [motion] = useState(() => matchMedia("(prefers-reduced-motion: reduce)"));
	const [shown, setShown] = useState(opening ? "" : text);
	const previous = text.startsWith(shown) ? shown : "";
	const immediate = text.length - previous.length <= 3 || motion.matches || document.hidden || answerFence.test(text);
	const visible = immediate ? text : previous || prefix(text, 3);
	const pending = visible.length < text.length;
	const target = useRef({ text, offset: visible.length });
	useLayoutEffect(() => {
		target.current = { text, offset: visible.length };
		if (visible !== shown) setShown(visible);
	}, [text, visible, shown]);

	useLayoutEffect(() => {
		if (!pending) return;
		let last = performance.now();
		let speed = 0.18; // About three characters per frame at 60 Hz.
		let frame = requestAnimationFrame(draw);
		function draw(now: number) {
			const { text, offset } = target.current;
			// Catch up in about 420 ms. Cap elapsed time at a fifth of that window
			// so a slow first paint cannot consume a whole burst before it is seen.
			const catchUpMs = 420;
			speed = Math.max(speed, (text.length - offset) / catchUpMs);
			const elapsed = Math.min(now - last, catchUpMs / 5);
			const step = Math.max(1, Math.round(elapsed * speed));
			last = now;
			setShown(prefix(text, offset + step));
			frame = requestAnimationFrame(draw);
		}
		const finish = () => setShown(target.current.text);
		document.addEventListener("visibilitychange", finish);
		motion.addEventListener("change", finish);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("visibilitychange", finish);
			motion.removeEventListener("change", finish);
		};
	}, [motion, pending]);
	return <Prefix.Provider value={pending ? visible : undefined}>{children}</Prefix.Provider>;
}

export function AssistantReply({
	content,
	turn,
	stage,
	canAddToDraft = false,
	children,
}: {
	content: string;
	turn: string;
	stage: "live" | "latest" | "history";
	canAddToDraft?: boolean;
	children?: ReactNode;
}) {
	const partial = stage === "history" ? undefined : use(Prefix);
	const draft = use(AnswerDraft);
	const text = partial ?? content;
	const streaming = stage === "live" || partial !== undefined;
	return (
		<>
			<WorkspaceView slot="Message" value={{ author: "assistant", text, streaming }}>
				<AnswerDraft.Provider value={!streaming && canAddToDraft ? draft : null}>
					<AnswerTurn.Provider value={turn}>
						<MessageMarkdown content={text} isAnimating={streaming} />
					</AnswerTurn.Provider>
				</AnswerDraft.Provider>
			</WorkspaceView>
			{!streaming && children}
		</>
	);
}

const RichMessage = lazy(() => import("./message-markdown"));

// Evaluate only if the rich renderer is unavailable. Keep text on both sides of each panel.
function PlainMessage({ content }: { content: string }) {
	return <div className="text-conversation whitespace-pre-wrap [overflow-wrap:anywhere]">{plainReply(content)}</div>;
}

function MessageMarkdown({ content, isAnimating }: { content: string; isAnimating?: boolean }) {
	if (!isAnimating && /^\p{L}[\p{L}\p{N} ,!?…'’-]*\.?$/u.test(content)) {
		return (
			<div className="typeset-reply" data-reply-prose="">
				<p>{content}</p>
			</div>
		);
	}
	return (
		<FormattedReply plain={<PlainMessage content={content} />} pending={<PendingMessage content={content} />}>
			<RichMessage content={content} isAnimating={isAnimating ?? false} />
		</FormattedReply>
	);
}

function PendingMessage({ content }: { content: string }) {
	const markup = content.search(/[*_`<~#[|\\]|^[ \t]*([-+>] |\d+\. )/m);
	return (
		<div className="text-conversation min-h-[1lh] whitespace-pre-wrap [overflow-wrap:anywhere]" aria-busy="true">
			{markup < 0 ? content : content.slice(0, markup)}
			{markup >= 0 && (
				<span aria-hidden="true" className="inline-block h-2 w-12 rounded-full bg-muted-foreground/20" />
			)}
		</div>
	);
}
