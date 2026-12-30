import { isCompositionKey } from "@tome/shared";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
	window.addEventListener("resize", onChange);
	return () => window.removeEventListener("resize", onChange);
}

function viewport() {
	if (window.matchMedia("(min-width: 64rem)").matches) return "wide";
	return window.matchMedia("(min-width: 48rem)").matches ? "tablet" : "phone";
}

export function useViewport() {
	return useSyncExternalStore(subscribe, viewport);
}

/** A dialog can be rendered through a portal outside the pane that owns it. */
export function isModalOpen() {
	return document.querySelector('[aria-modal="true"]') !== null;
}

export function useDismissOnEscape(onDismiss: (() => void) | undefined) {
	const surface = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		if (!onDismiss) return;
		const dismiss = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || isCompositionKey(event) || isModalOpen()) return;
			const panel = surface.current;
			if (!panel || panel.closest("[inert]")) return;
			// Removing the focused control sends the next keystroke to the document body.
			const target = event.target;
			if (target !== document.body && !(target instanceof Node && panel.contains(target))) return;
			event.preventDefault();
			onDismiss();
		};
		document.addEventListener("keydown", dismiss);
		return () => document.removeEventListener("keydown", dismiss);
	}, [onDismiss]);
	return surface;
}
