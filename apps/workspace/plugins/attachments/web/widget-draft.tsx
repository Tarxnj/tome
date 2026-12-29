import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { WidgetReview } from "./widget-review";
import { WidgetControls } from "./widget-controls";
import { AnswerDraft } from "../../chat/web/answer-draft";
import type { WidgetStorage } from "./widget-bridge";
import { ExtensionFrame } from "../../extension-manager/web/extension-frame";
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

export function WidgetDraftFrame({
	attachment,
	entry,
	storage,
}: {
	attachment: string;
	entry: Pick<DisplayExtension, "key" | "html" | "name">;
	storage: WidgetStorage;
}) {
	const owner = useContext(AnswerDraft);
	const [port, connect] = useState<MessagePort>();
	const linked = useRef<MessagePort>(undefined);
	const reviewing = useRef(false);
	useLayoutEffect(() => () => linked.current?.close(), []);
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
				onWidgetPort={(next) => {
					if (linked.current) return next.close();
					linked.current = next;
					connect(next);
				}}
				fill
				{...(owner && {
					onOfferDraft: (value: unknown) => {
						if (
							activeScope.current !== scope ||
							reviewing.current ||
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
			{port && (
				<WidgetControls
					attachment={attachment}
					port={port}
					writable={!!owner}
					busy={!!offer}
					reviewing={reviewing}
				/>
			)}
			{offer && offer.scope === scope && owner && (
				<WidgetReview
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
