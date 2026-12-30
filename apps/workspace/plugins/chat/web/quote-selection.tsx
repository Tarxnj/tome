import { isCompositionKey, shortcutDefinition } from "@tome/shared";
import { useShortcuts } from "@/lib/use-shortcuts";
import { useLabels } from "@/lib/language";
import { MessageSquareQuoteIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/primitives";
import { isModalOpen } from "@/lib/use-viewport";

function excerpt(root: HTMLElement | null) {
	const selection = window.getSelection();
	if (!root || !selection || selection.isCollapsed || selection.rangeCount !== 1 || isModalOpen()) return;
	const range = selection.getRangeAt(0);
	const common = range.commonAncestorContainer;
	const parent = common instanceof Element ? common : common.parentElement;
	const source = parent?.closest<HTMLElement>("[data-reply-prose],[data-chat-message],[data-quote-source]");
	if (!source || !root.contains(source)) return;
	const text = selection.toString();
	if (!text.trim()) return;
	const box = range.getBoundingClientRect();
	const top = box.top >= 52 ? box.top - 46 : box.bottom + 6;
	const left = Math.max(8, Math.min(innerWidth - 160, (box.left + box.right) / 2 - 76));
	return {
		body: source.dataset.quoteSource ? `${source.dataset.quoteSource}\n${text}` : text,
		top: Math.min(top, innerHeight - 52),
		left,
	};
}

export function QuoteSelection({
	root,
	onQuote,
}: {
	root: RefObject<HTMLDivElement | null>;
	onQuote: (text: string) => void;
}) {
	const t = useLabels();
	const shortcuts = useShortcuts();

	const [picked, setPicked] = useState<ReturnType<typeof excerpt>>();
	useEffect(() => {
		const update = () => setPicked(excerpt(root.current));
		const clear = () => setPicked(undefined);
		document.addEventListener("selectionchange", update);
		window.addEventListener("scroll", clear, true);
		window.addEventListener("resize", clear);
		return () => {
			document.removeEventListener("selectionchange", update);
			window.removeEventListener("scroll", clear, true);
			window.removeEventListener("resize", clear);
		};
	}, [root]);
	const quote = useCallback(() => {
		const current = excerpt(root.current);
		setPicked(undefined);
		if (!current || current.body !== picked?.body) return;
		window.getSelection()?.removeAllRanges();
		onQuote(current.body);
	}, [onQuote, picked, root]);
	useEffect(() => {
		if (!picked) return;
		const keydown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || isCompositionKey(event) || isModalOpen()) return;
			if (event.key === "Escape") setPicked(undefined);
			if (shortcuts.matches("quote", event)) {
				event.preventDefault();
				quote();
			}
		};
		document.addEventListener("keydown", keydown);
		return () => document.removeEventListener("keydown", keydown);
	}, [shortcuts, picked, quote]);
	if (!picked) return null;
	return createPortal(
		<Button
			size="sm"
			variant="outline"
			aria-keyshortcuts={shortcuts.aria("quote")}
			title={shortcuts.text("quote") || t(shortcutDefinition("quote").label)}
			className="fixed z-40 h-10 w-38 gap-2 rounded-xl border-border bg-popover text-popover-foreground shadow-lg"
			style={{ top: picked.top, left: picked.left }}
			onMouseDown={(event) => event.preventDefault()}
			onClick={quote}
		>
			<HugeiconsIcon icon={MessageSquareQuoteIcon} size={15} /> {t(shortcutDefinition("quote").label)}
		</Button>,
		document.body,
	);
}
