import { type AppFrame, type PreviewAction, previewLimits } from "@tome/shared";
import { ResponseError } from "@tome/spine/client";
import { requestJson } from "@/lib/http-client";
import { useEffect, useEffectEvent, useRef, useState } from "react";

type Fit = Extract<PreviewAction, { action: "fit" }>;

/** Only the host panel drives the running page. A reader or a phone follows its current frame. */
export function usePreviewSize(frame: AppFrame | undefined, path: string) {
	const [retrySize, setRetrySize] = useState<() => void>();
	const panel = useRef<HTMLDivElement>(null);
	const viewportId = frame?.viewport === "desktop" ? frame.viewportId : undefined;
	const currentFrame = useEffectEvent(() => frame);
	useEffect(() => {
		setRetrySize(undefined);
		const target = panel.current;
		if (!target || viewportId === undefined) return;
		const controller = new AbortController();
		const { signal } = controller;
		let timer: number | undefined;
		let queued: Fit | undefined;
		let sending = false;
		let initial = true;
		// An accepted resize may precede the next picture, especially when the tab is hidden.
		let applied: Pick<Fit, "width" | "height"> | undefined = currentFrame();
		async function submit(retried = false) {
			timer = undefined;
			if (sending || !queued || signal.aborted) return;
			const size = queued;
			queued = undefined;
			setRetrySize(undefined);
			if (applied?.width === size.width && applied.height === size.height) return;
			sending = true;
			try {
				await requestJson(path, { method: "POST", body: JSON.stringify(size), signal });
				applied = size;
			} catch (error) {
				applied = undefined;
				if (signal.aborted || queued) return;
				if (!retried && (!(error instanceof ResponseError) || error.status >= 500)) {
					queued = size;
					timer = window.setTimeout(() => void submit(true), 250);
				} else
					setRetrySize(() => () => {
						if (queued || signal.aborted) return;
						queued = size;
						void submit();
					});
			} finally {
				sending = false;
				if (queued && timer === undefined) void submit();
			}
		}
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			const { width, height } = entry.contentRect;
			clearTimeout(timer);
			queued = undefined;
			if (!width || !height) return;
			const scale = Math.min(1, previewLimits.maxWidth / width, previewLimits.maxHeight / height);
			queued = {
				action: "fit",
				viewportId,
				width: Math.max(previewLimits.minEdge, Math.round(width * scale)),
				height: Math.max(previewLimits.minEdge, Math.round(height * scale)),
			};
			// Show a new app immediately. During a drag only send the final size after a short pause.
			timer = window.setTimeout(() => void submit(), initial ? 0 : 100);
			initial = false;
		});
		observer.observe(target);
		return () => {
			controller.abort();
			observer.disconnect();
			clearTimeout(timer);
			queued = undefined;
		};
	}, [viewportId, path]);
	return { panel, retrySize };
}
