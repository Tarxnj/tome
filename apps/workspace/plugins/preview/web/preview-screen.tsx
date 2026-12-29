import { useLabels } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { useScreenPointer } from "@/lib/use-screen-pointer";
import type { AppFrame, PreviewInput } from "@tome/shared";

export function usePreviewFrame(
	path: string,
	read: (url: string, signal: AbortSignal) => Promise<AppFrame>,
	attempt = 0,
) {
	const t = useLabels();

	const activeUntil = useRef(0);
	const [frame, show] = useState<AppFrame>();
	const [failure, setFailure] = useState<string | null>("");
	useEffect(() => {
		show(undefined);
		setFailure("");
		if (!path) return;
		let timer: number | undefined;
		let version = -1;
		let controller: AbortController | undefined;
		async function poll(signal: AbortSignal) {
			const start = performance.now();
			const query = version >= 0 ? "&wait=1" : attempt ? `&retry=${attempt}` : "";
			try {
				const next = await read(`${path}?version=${version}${query}`, signal);
				if (signal.aborted) return;
				if (version < 0) setFailure("");
				version = next.version;
				show((previous) => {
					if (
						next.image ||
						!previous ||
						previous.version !== next.version ||
						previous.viewportId !== next.viewportId ||
						previous.width !== next.width ||
						previous.height !== next.height
					)
						return next;
					return previous.title === next.title && previous.error === next.error
						? previous
						: { ...next, image: previous.image };
				});
				// Spend extra bandwidth only during interaction. Static pages still wait on the host.
				const now = performance.now();
				const interval = now < activeUntil.current ? 20 : 40;
				timer = window.setTimeout(() => void poll(signal), Math.max(0, interval - (now - start)));
			} catch (error) {
				if (signal.aborted) return;
				version = -1;
				show(undefined);
				setFailure(error instanceof Error ? error.message : null);
			}
		}
		function stop() {
			controller?.abort();
			clearTimeout(timer);
		}
		function resume() {
			stop();
			if (document.hidden) return;
			controller = new AbortController();
			void poll(controller.signal);
		}
		resume();
		document.addEventListener("visibilitychange", resume);
		return () => {
			document.removeEventListener("visibilitychange", resume);
			stop();
		};
	}, [path, read, attempt]);
	function interacting() {
		activeUntil.current = performance.now() + 300;
	}
	return { interacting, frame, failure: failure ?? t("Preview disconnected.") };
}

export function PreviewScreen({ frame, send }: { frame: AppFrame; send?: (input: PreviewInput) => Promise<void> }) {
	const t = useLabels();

	const screen = useRef<HTMLButtonElement>(null);
	const queue = useRef<PreviewInput[]>([]);
	const busy = useRef(false);
	const interactive = !!send;
	useEffect(() => {
		if (!interactive) return;
		const pending = queue.current;
		return () => {
			pending.length = 0;
		};
	}, [interactive]);
	async function dispatch(input: PreviewInput) {
		const pending = queue.current;
		const last = pending.at(-1);
		if (last?.action === "scroll" && last.viewportId === frame.viewportId && input.action === "scroll") {
			last.deltaX = Math.max(-2000, Math.min(2000, (last.deltaX ?? 0) + (input.deltaX ?? 0)));
			last.delta = Math.max(-2000, Math.min(2000, last.delta + input.delta));
			return;
		}
		pending.push({ ...input, viewportId: frame.viewportId });
		if (busy.current) return;
		busy.current = true;
		try {
			for (let item = pending.shift(); item; item = pending.shift()) await send?.(item);
		} finally {
			busy.current = false;
		}
	}
	// A resize can change the dimensions before its picture arrives. Keep keyboard focus and queued input.
	const image = frame.image ? (
		<img
			draggable={false}
			alt={frame.title || t("Running app")}
			width={frame.width}
			height={frame.height}
			src={`data:image/jpeg;base64,${frame.image}`}
			className="block w-full"
		/>
	) : (
		<span role="status">{t("Loading preview…")}</span>
	);
	const { point, gestures } = useScreenPointer(
		screen,
		frame.width,
		frame.height,
		send && frame.image ? (input) => void dispatch({ action: "scroll", ...input }) : undefined,
	);
	const size = {
		width: frame.viewport === "desktop" ? "100%" : frame.width,
		maxWidth: `min(100%, ${(100 * frame.width) / frame.height}cqh)`,
	};
	if (!send) return <div style={size}>{image}</div>;
	return (
		<button
			ref={screen}
			type="button"
			aria-label={t("Interact with app")}
			aria-busy={!frame.image}
			className="touch-pinch-zoom rounded-md overflow-hidden outline-ring focus-visible:outline-2 cursor-pointer"
			style={size}
			{...gestures}
			onClick={(e) => {
				if (!frame.image) return;
				e.currentTarget.focus();
				void dispatch({ action: "click", ...point(e) });
			}}
			onKeyDown={(e) => {
				if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Tab") return;
				e.preventDefault();
				void dispatch(e.key.length === 1 ? { action: "text", text: e.key } : { action: "key", key: e.key });
			}}
		>
			{image}
		</button>
	);
}
