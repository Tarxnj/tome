import { useLayoutEffect, useRef, type UIEvent } from "react";

export function useMessageLog(latest: string | number | undefined) {
	const ref = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const position = useRef(0);
	useLayoutEffect(() => {
		const node = ref.current;
		if (!latest || !node) return;
		const reveal = () => {
			// The next reply can arrive before the browser delivers an upward scroll event.
			if (node.scrollTop < position.current - 1 && node.scrollHeight - node.clientHeight - node.scrollTop >= 50)
				following.current = false;
			if (!following.current) return;
			node.scrollTop = node.scrollHeight;
			position.current = node.scrollTop;
		};
		reveal();
		const resize = new ResizeObserver(reveal);
		resize.observe(node);
		return () => resize.disconnect();
	}, [latest]);

	function onScroll({ currentTarget: node }: UIEvent<HTMLDivElement>) {
		position.current = node.scrollTop;
		following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 50;
	}
	function followLatest() {
		const node = ref.current;
		following.current = true;
		if (!node) return;
		node.scrollTop = node.scrollHeight;
		position.current = node.scrollTop;
	}
	return { log: { ref, onScroll }, followLatest };
}
