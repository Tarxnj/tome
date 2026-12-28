import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLabels } from "@/lib/language";
import { Button } from "@/components/ui/primitives";
import { AnswerDraft } from "../../chat/web/answer-draft";
import { ExtensionFrame, type FrameState } from "../../extension-manager/web/extension-frame";
import type { DisplayExtension } from "../../extension-manager/web/ui-extensions";

function draftText(value: unknown) {
	if (typeof value !== "string" || value.length > 2_000) return;
	const text = value
		.replace(/\r\n?|\u2028|\u2029/g, "\n")
		.replace(/\t/g, "    ")
		.trim();
	if (
		!text ||
		text.length > 2_000 ||
		/[\p{Cc}\p{Cf}]|\u034f|\u115f|\u1160|\u17b4|\u17b5|\u2800|\u3164|\uffa0/u.test(text.replaceAll("\n", ""))
	)
		return;
	return text;
}

function Review({ text, add, dismiss }: { text: string; add: () => void; dismiss: () => void }) {
	const t = useLabels();
	const hint = useId();
	const [reviewed, setReviewed] = useState(false);
	const content = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const node = content.current;
		if (!node) return;
		const check = () => {
			if (node.scrollHeight - node.scrollTop - node.clientHeight <= 2) setReviewed(true);
		};
		check();
		const observer = new ResizeObserver(check);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);
	return (
		<section
			aria-label={t("Widget suggestion")}
			className="mt-3 flex max-h-[min(35dvh,14rem)] min-h-0 shrink-0 flex-col gap-2 border-t border-border pt-3 text-sm"
		>
			<strong className="shrink-0 font-medium">{t("Widget suggestion")}</strong>
			<textarea
				ref={content}
				aria-label={t("Suggested message")}
				aria-describedby={reviewed ? undefined : hint}
				readOnly
				rows={3}
				value={text}
				dir="auto"
				className="min-h-0 resize-none overflow-auto whitespace-pre-wrap bg-transparent text-[13px] [overflow-wrap:anywhere] [unicode-bidi:plaintext] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
				onScroll={({ currentTarget: node }) => {
					if (node.scrollHeight - node.scrollTop - node.clientHeight <= 2) setReviewed(true);
				}}
			/>
			{!reviewed && (
				<p id={hint} className="shrink-0 text-xs text-muted-foreground">
					{t("Read to the end before adding.")}
				</p>
			)}
			<div className="flex shrink-0 flex-wrap gap-2">
				<Button size="sm" disabled={!reviewed} aria-describedby={reviewed ? undefined : hint} onClick={add}>
					{t("Add to draft")}
				</Button>
				<Button size="sm" variant="ghost" aria-label={t("Dismiss widget suggestion")} onClick={dismiss}>
					{t("Dismiss")}
				</Button>
			</div>
		</section>
	);
}

export function WidgetDraftFrame({
	entry,
	storage,
}: {
	entry: Pick<DisplayExtension, "key" | "html" | "name">;
	storage: FrameState;
}) {
	const owner = useContext(AnswerDraft);
	const scope = useMemo(() => ({ owner, key: entry.key, html: entry.html }), [owner, entry.key, entry.html]);
	const activeScope = useRef<typeof scope | undefined>(scope);
	type Offer = { scope: typeof scope; text: string; returnTo: HTMLElement | null };
	const [offer, setOffer] = useState<Offer>();
	const pending = useRef<Offer>(undefined);
	const muted = useRef(false);
	const last = useRef(-Infinity);
	useLayoutEffect(() => {
		activeScope.current = scope;
		pending.current = undefined;
		muted.current = false;
		last.current = -Infinity;
		setOffer(undefined);
		return () => {
			activeScope.current = undefined;
			pending.current = undefined;
			muted.current = true;
		};
	}, [scope]);
	const discard = () => {
		pending.current = undefined;
		setOffer(undefined);
	};
	return (
		<>
			<ExtensionFrame
				entry={entry}
				view="widget"
				storage={storage}
				fill
				{...(owner && {
					onOfferDraft: (value: unknown) => {
						if (
							activeScope.current !== scope ||
							muted.current ||
							pending.current ||
							performance.now() - last.current < 1_000
						)
							return;
						const text = draftText(value);
						if (!text) return;
						const focused = document.activeElement;
						const next = { scope, text, returnTo: focused instanceof HTMLElement ? focused : null };
						pending.current = next;
						last.current = performance.now();
						setOffer(next);
					},
				})}
			/>
			{offer && offer.scope === scope && owner && (
				<Review
					key={offer.text}
					text={offer.text}
					add={() => {
						if (pending.current !== offer || offer.scope.owner !== owner) return;
						discard();
						owner(offer.text);
					}}
					dismiss={() => {
						muted.current = true;
						discard();
						if (offer.returnTo?.isConnected) offer.returnTo.focus();
					}}
				/>
			)}
		</>
	);
}
