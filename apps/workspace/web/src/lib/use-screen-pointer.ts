import { type MouseEvent, type PointerEvent, type RefObject, useRef, useEffect, useEffectEvent } from "react";

export function useScreenPointer(
	target: RefObject<HTMLElement | null>,
	width: number,
	height: number,
	scroll?: (input: { x: number; y: number; delta: number; deltaX: number }) => void,
) {
	const swipe = useRef<{ id: number; y: number; moved: boolean } | null>(null);
	function point(event: Pick<MouseEvent<HTMLElement>, "currentTarget" | "clientX" | "clientY">) {
		const rect = event.currentTarget.getBoundingClientRect();
		const pixel = (value: number, max: number) => Math.max(0, Math.min(max - 1, Math.round(value)));
		return {
			x: pixel(((event.clientX - rect.left) * width) / rect.width, width),
			y: pixel(((event.clientY - rect.top) * height) / rect.height, height),
		};
	}

	const enabled = !!scroll;
	const wheel = useEffectEvent((e: WheelEvent) => {
		const element = target.current;
		if (!element || !scroll || e.ctrlKey || e.metaKey) return;
		e.preventDefault();
		const pixels = (value: number, extent: number) =>
			Math.max(
				-2000,
				Math.min(
					2000,
					value *
						(e.deltaMode === WheelEvent.DOM_DELTA_PAGE
							? extent
							: e.deltaMode === WheelEvent.DOM_DELTA_LINE
								? 16
								: 1),
				),
			);
		scroll({
			...point({ currentTarget: element, clientX: e.clientX, clientY: e.clientY }),
			delta: pixels(e.deltaY, height),
			deltaX: pixels(e.deltaX, width),
		});
	});
	useEffect(() => {
		const element = target.current;
		if (!enabled || !element) return;
		const handle = (e: WheelEvent) => wheel(e);
		element.addEventListener("wheel", handle, { passive: false });
		return () => element.removeEventListener("wheel", handle);
	}, [enabled, target]);

	// A touch drag can produce a compatibility mouse sequence when the finger lifts.
	function suppressDrag(event: MouseEvent<HTMLElement>) {
		if (swipe.current?.moved && event.detail) {
			event.preventDefault();
			event.stopPropagation();
		}
	}
	const gestures = {
		onPointerDown(event: PointerEvent<HTMLElement>) {
			swipe.current =
				scroll && event.pointerType === "touch" && event.isPrimary
					? { id: event.pointerId, y: event.clientY, moved: false }
					: null;
		},
		onPointerMove(event: PointerEvent<HTMLElement>) {
			const start = swipe.current;
			if (!scroll || !start || start.id !== event.pointerId) return;
			const distance = start.y - event.clientY;
			if (!distance || (!start.moved && Math.abs(distance) < 6)) return;
			start.moved = true;
			start.y = event.clientY;
			const delta = (distance * height) / event.currentTarget.getBoundingClientRect().height;
			scroll({ ...point(event), deltaX: 0, delta: Math.max(-2000, Math.min(2000, delta)) });
		},
		onPointerCancel() {
			swipe.current = null;
		},
		onClickCapture: suppressDrag,
		onMouseDownCapture: suppressDrag,
		onMouseUpCapture: suppressDrag,
	};
	return { point, gestures };
}
