import { useEffect, useState } from "react";
import type { AppFrame, PreviewInput } from "@tome/shared";

export function usePreviewFrame(
	path: string,
	read: (url: string, signal: AbortSignal) => Promise<AppFrame>,
	attempt = 0,
) {
	const [frame, show] = useState<AppFrame>();
	const [failure, setFailure] = useState("");
	useEffect(() => {
		show(undefined);
		setFailure("");
		if (!path) return;
		const controller = new AbortController();
		const { signal } = controller;
		let timer: number;
		let version = -1;
		async function poll() {
			if (!document.hidden) {
				try {
					const next = await read(
						`${path}?version=${version}${attempt && version === -1 ? `&retry=${attempt}` : ""}`,
						signal,
					);
					if (signal.aborted) return;
					version = next.version;
					show((previous) =>
						previous &&
						!next.image &&
						previous.version === next.version &&
						previous.title === next.title &&
						previous.error === next.error &&
						previous.width === next.width &&
						previous.height === next.height
							? previous
							: { ...next, image: next.image || previous?.image || "" },
					);
				} catch (error) {
					if (!signal.aborted) {
						show(undefined);
						setFailure(error instanceof Error ? error.message : "Preview disconnected.");
					}
					return;
				}
			}
			if (!signal.aborted) timer = window.setTimeout(poll, document.hidden ? 2000 : 240);
		}
		void poll();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [path, read, attempt]);
	return { frame, failure };
}

export function PreviewScreen({ frame, send }: { frame: AppFrame; send?: (input: PreviewInput) => Promise<void> }) {
	const image = (
		<img
			draggable={false}
			alt={frame.title || "Running app"}
			src={`data:image/jpeg;base64,${frame.image}`}
			className="block w-full"
		/>
	);
	if (!send) return <div style={{ width: frame.width, maxWidth: "100%" }}>{image}</div>;
	const point = (el: HTMLButtonElement, x: number, y: number) => {
		const rect = el.getBoundingClientRect();
		return {
			x: Math.round(((x - rect.left) * frame.width) / rect.width),
			y: Math.round(((y - rect.top) * frame.height) / rect.height),
		};
	};
	return (
		<button
			type="button"
			aria-label="Interact with app"
			className="rounded-md overflow-hidden outline-ring focus-visible:outline-2 cursor-pointer"
			style={{ width: frame.width, maxWidth: "100%" }}
			onClick={(e) => {
				e.currentTarget.focus();
				void send({ action: "click", ...point(e.currentTarget, e.clientX, e.clientY) });
			}}
			onWheel={(e) =>
				void send({
					action: "scroll",
					...point(e.currentTarget, e.clientX, e.clientY),
					delta: Math.min(2000, Math.max(-2000, e.deltaY)),
				})
			}
			onKeyDown={(e) => {
				if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Tab") return;
				e.preventDefault();
				void send(e.key.length === 1 ? { action: "text", text: e.key } : { action: "key", key: e.key });
			}}
		>
			{image}
		</button>
	);
}
