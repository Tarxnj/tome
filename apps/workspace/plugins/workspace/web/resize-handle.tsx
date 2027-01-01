import { useLanguage } from "@/lib/language";
import { useRef, useState, useLayoutEffect, type PointerEvent } from "react";

type Divider =
	| { kind: "sidebar"; reset: number }
	| { kind: "pane"; atStart: boolean; stacked: boolean }
	| { kind: "split"; across: boolean };

type ResizeProps = Divider & {
	label: string;
	value: number;
	min: number;
	max: number;
	step: number;
	onResize: (value: number, finished: boolean) => void;
};

export function ResizeHandle(props: ResizeProps) {
	const { label, min, step, onResize, kind } = props;
	const handle = useRef<HTMLHRElement>(null);
	const [limit, setLimit] = useState(props.max);
	const relative = kind === "split" || (kind === "pane" && props.stacked);
	useLayoutEffect(() => {
		if (relative) return;
		const parent = kind === "sidebar" ? document.documentElement : handle.current?.parentElement;
		if (!parent) return;
		const measure = () => setLimit(Math.floor(parent.clientWidth * (kind === "sidebar" ? 0.42 : 0.52)));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(parent);
		return () => observer.disconnect();
	}, [kind, relative]);
	const max = relative ? props.max : Math.max(min, Math.min(limit, props.max));
	const value = Math.min(max, props.value);
	const vertical = props.kind === "split" ? props.across : !relative;
	const fromEnd = props.kind === "pane" && !props.atStart;
	const mirror = useLanguage().direction === "rtl" && !relative;
	const sign = fromEnd !== mirror ? -1 : 1;
	const drag = useRef<{ id: number; start: number; value: number; preferred: number; scale: number } | null>(null);
	const position = (e: PointerEvent) => (vertical ? e.clientX : e.clientY);
	function move(next: number, finished: boolean) {
		onResize(Math.max(min, Math.min(max, Math.round(next))), finished);
	}
	function track(e: PointerEvent, finished: boolean) {
		const initial = drag.current;
		if (initial?.id !== e.pointerId) return;
		const delta = position(e) - initial.start;
		if (delta) move(initial.value + sign * delta * initial.scale, finished);
		else onResize(initial.preferred, finished);
		if (finished) drag.current = null;
	}
	function cancel(id: number) {
		if (drag.current?.id !== id) return;
		const { preferred } = drag.current;
		drag.current = null;
		onResize(preferred, true);
	}
	const placement =
		props.kind === "sidebar"
			? "absolute top-0 -end-0.5 h-full w-1"
			: props.kind === "pane"
				? vertical
					? "relative w-1 h-full"
					: "relative w-full h-1"
				: `relative bg-border/60 ${vertical ? "w-1.5 h-full" : "h-1.5 w-full"}`;
	return (
		<hr
			ref={handle}
			aria-label={label}
			aria-orientation={vertical ? "vertical" : "horizontal"}
			aria-valuemin={min}
			aria-valuemax={max}
			aria-valuenow={value}
			aria-valuetext={`${value}${relative ? "%" : " px"}`}
			style={props.kind === "pane" && props.atStart ? { order: -1 } : undefined}
			className={`resize-handle z-10 m-0 hidden shrink-0 select-none touch-none border-0 hover:bg-ring/35 focus-visible:bg-ring/50 ${max > min ? "md:block" : ""} ${placement}`}
			tabIndex={0}
			onKeyDown={(e) => {
				const previous = vertical ? "ArrowLeft" : "ArrowUp";
				const next = vertical ? "ArrowRight" : "ArrowDown";
				if (e.key === "Escape" && drag.current) {
					const { id } = drag.current;
					cancel(id);
					e.currentTarget.releasePointerCapture(id);
				} else if (e.key === previous) move(value - sign * step, true);
				else if (e.key === next) move(value + sign * step, true);
				else if (e.key === "Home") move(min, true);
				else if (e.key === "End") move(max, true);
				else return;
				e.preventDefault();
			}}
			onPointerDown={(e) => {
				if (e.button !== 0 || drag.current) return;
				const container = e.currentTarget.parentElement;
				if (!container) return;
				const span = vertical ? container.clientWidth : container.clientHeight;
				if (!span) return;
				e.preventDefault();
				e.currentTarget.focus({ preventScroll: true });
				e.currentTarget.setPointerCapture(e.pointerId);
				drag.current = {
					id: e.pointerId,
					start: position(e),
					value,
					preferred: props.value,
					scale: relative ? 100 / span : 1,
				};
			}}
			onPointerMove={(e) => track(e, false)}
			onPointerUp={(e) => track(e, true)}
			onLostPointerCapture={(e) => cancel(e.pointerId)}
			onDoubleClick={props.kind === "sidebar" ? () => move(props.reset, true) : undefined}
		/>
	);
}
