import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

export function useDraftTextarea(textareaRef: RefObject<HTMLTextAreaElement | null>, text: string, autoFocus: boolean) {
	useEffect(() => {
		if (autoFocus) textareaRef.current?.focus();
	}, [autoFocus, textareaRef]);

	const resizeDraft = useRef<() => void>(undefined);
	useLayoutEffect(() => {
		const field = textareaRef.current;
		if (!field || CSS.supports("field-sizing", "content")) return;
		resizeDraft.current = () => {
			field.style.height = "auto";
			if (field.value) field.style.height = `${field.scrollHeight}px`;
		};
		let frame = 0;
		const observer = new ResizeObserver(() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => resizeDraft.current?.());
		});
		observer.observe(field);
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			resizeDraft.current = undefined;
		};
	}, [textareaRef]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: React applies draft text to the field before layout.
	useLayoutEffect(() => resizeDraft.current?.(), [text]);
}
