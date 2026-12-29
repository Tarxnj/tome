import { useCallback, useRef } from "react";

/** Place the ref on the growing content, directly inside its scroll container. */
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
			jump.current = () => update(true);
			align();
			box.addEventListener("scroll", align);
			const observer = new ResizeObserver(align);
			observer.observe(content);
			observer.observe(box);
			return () => {
				jump.current = null;
				box.removeEventListener("scroll", align);
				observer.disconnect();
			};
		},
		[active, pause, resume],
	);
	return { contentRef, followLatest: () => jump.current?.() };
}
