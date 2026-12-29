import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useLabels } from "@/lib/language";
import { Button } from "@/components/ui/primitives";

export function WidgetReview({
	text,
	add,
	dismiss,
	prompt,
}: {
	text: string | undefined;
	add: () => void;
	dismiss: () => void;
	prompt?: { title: string; label: string; detail: ReactNode; confirm: string; cancel: string };
}) {
	const t = useLabels();
	const hint = useId();
	const [reviewed, setReviewed] = useState(text === undefined);
	const content = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const node = content.current;
		if (!node) return;
		const check = () => {
			if (node.scrollHeight - node.scrollTop - node.clientHeight <= 2) setReviewed(true);
		};
		check();
		// Removing the scroll hint resizes the field itself. Leave the resize pass before updating it.
		let frame = 0;
		const observer = new ResizeObserver(() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(check);
		});
		observer.observe(node);
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
		};
	}, []);
	return (
		<section
			aria-label={prompt?.title ?? t("Widget suggestion")}
			className="relative z-20 mt-3 flex max-h-[min(35dvh,14rem)] min-h-0 shrink-0 flex-col gap-2 overflow-y-auto border-t border-border bg-card pt-3 text-sm"
		>
			<strong className="shrink-0 font-medium">{prompt?.title ?? t("Widget suggestion")}</strong>
			{prompt && <p className="shrink-0 text-xs wrap-anywhere">{prompt.detail}</p>}
			{text !== undefined && (
				<textarea
					ref={content}
					aria-label={prompt?.label ?? t("Suggested message")}
					aria-describedby={reviewed ? undefined : hint}
					readOnly
					rows={3}
					value={text}
					dir="auto"
					className="min-h-8 resize-none overflow-auto whitespace-pre-wrap bg-transparent text-[13px] [overflow-wrap:anywhere] [unicode-bidi:plaintext] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
					onScroll={({ currentTarget: node }) => {
						if (node.scrollHeight - node.scrollTop - node.clientHeight <= 2) setReviewed(true);
					}}
				/>
			)}
			{!reviewed && (
				<p id={hint} className="shrink-0 text-xs text-muted-foreground">
					{prompt ? t("Read to the end before continuing.") : t("Read to the end before adding.")}
				</p>
			)}
			<div className="flex shrink-0 flex-wrap gap-2">
				<Button size="sm" disabled={!reviewed} aria-describedby={reviewed ? undefined : hint} onClick={add}>
					{prompt?.confirm ?? t("Add to draft")}
				</Button>
				<Button
					size="sm"
					variant="ghost"
					aria-label={prompt?.cancel ?? t("Dismiss widget suggestion")}
					onClick={dismiss}
				>
					{prompt?.cancel ?? t("Dismiss")}
				</Button>
			</div>
		</section>
	);
}
