import { useCallback, useRef } from "react";

// A browser clamp followed by a new row in the same frame looks like a scroll up.
// Keep the previous end reachable until the next measurement of the content.
export function preserveScrollRange(list: HTMLElement, column: HTMLElement) {
	const style = getComputedStyle(list);
	const viewport = list.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
	const distance = Math.max(0, column.offsetHeight - viewport);
	list.style.gridTemplateRows = `minmax(calc(100% + ${distance}px), max-content)`;
}

/** Place the ref on the growing content directly inside a scroll-feed container. */
export function useFollowLatest({
	active = true,
	pause,
	resume = 1,
}: {
	active?: boolean;
	pause?: string;
	resume?: number;
} = {}) {
	const jump = useRef<() => void>(null);
	const contentRef = useCallback(
		(content: HTMLElement | null) => {
			const box = content?.parentElement;
			if (!content || !box || !active) return;
			let following = true;
			let lastTop = box.scrollTop;
			let lastEnd = 0;
			const update = (force = false) => {
				if (!box.clientHeight) return;
				const top = box.scrollTop;
				const end = box.scrollHeight - box.clientHeight;
				// The last row may grow before the browser dispatches a scroll to the previous end.
				if (force || end - top <= 1 || (top > lastTop && lastEnd - top <= resume)) following = true;
				else if (top < lastTop - 1) following = false;
				if (following && end - top > 1 && (!pause || !content.querySelector(pause))) box.scrollTop = end;
				lastTop = box.scrollTop;
				lastEnd = end;
			};
			const align = () => update();
			const resize = () => {
				preserveScrollRange(box, content);
				align();
			};
			jump.current = () => update(true);
			resize();
			box.addEventListener("scroll", align);
			const observer = new ResizeObserver(resize);
			observer.observe(content, { box: "border-box" });
			observer.observe(box);
			return () => {
				jump.current = null;
				box.removeEventListener("scroll", align);
				observer.disconnect();
				box.style.removeProperty("grid-template-rows");
			};
		},
		[active, pause, resume],
	);
	return { contentRef, followLatest: () => jump.current?.() };
}
