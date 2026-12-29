import { useShortcuts } from "@/lib/use-shortcuts";
import { useLabels } from "@/lib/language";
import { Check } from "typebox/value";
import { BrowserUpdateSchema, type BrowserInput, type ComputerControlState } from "@tome/shared";
import { ArrowLeft01Icon, ArrowRight01Icon, ComputerIcon, Globe02Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useScreenPointer } from "@/lib/use-screen-pointer";
import { api } from "@/lib/workspace-api";
import { connectSessionSocket } from "@/lib/session-socket";
import { cn } from "@/lib/class-names";
import { updateComputerStatus } from "@/lib/server-events";

const mouseButtons = ["left", "middle", "right", "back", "forward"] as const;

export function LiveScreenPane({
	agentId,
	status,
	onTakeControl,
}: {
	agentId: string;
	status: ComputerControlState | undefined;
	onTakeControl: (holder: "agent" | "human") => Promise<boolean>;
}) {
	const t = useLabels();
	const shortcuts = useShortcuts();

	const queryClient = useQueryClient();
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const wsRef = useRef<WebSocket | null>(null);
	const urlFocusedRef = useRef(false);
	const moveRafRef = useRef<number>(0);
	const pendingMoveRef = useRef<{ x: number; y: number; buttons: number } | null>(null);
	const [urlInput, setUrlInput] = useState("");
	const [screen, setScreen] = useState<"connecting" | "reconnecting" | "ready">("connecting");
	const [screenError, setScreenError] = useState<
		string | { label: "Could not display a browser frame." | "Could not read a browser update." } | null
	>(null);
	const isHuman = status?.holder === "human";

	useEffect(() => {
		if (!urlFocusedRef.current && status?.currentUrl) {
			setUrlInput(status.currentUrl === "about:blank" ? "" : status.currentUrl);
		}
	}, [status?.currentUrl]);

	useEffect(() => {
		let closed = false;
		let decoding = false;
		let latestFrame: { data: string; url?: string } | null = null;

		const decodeNext = (): void => {
			if (closed || decoding) return;
			const frame = latestFrame;
			if (!frame) return;
			latestFrame = null;
			decoding = true;
			const source = wsRef.current;
			const img = new Image();
			img.onload = () => {
				decoding = false;
				if (closed) return;
				if (source !== wsRef.current) return decodeNext();
				const canvas = canvasRef.current;
				const ctx = canvas?.getContext("2d");
				if (canvas && ctx) {
					ctx.drawImage(img, 0, 0, 1280, 800);
					if (!urlFocusedRef.current && frame.url && frame.url !== "about:blank") {
						setUrlInput(frame.url);
					}
					setScreenError(null);
					setScreen("ready");
				}
				decodeNext();
			};
			img.onerror = () => {
				if (!closed && source === wsRef.current) setScreenError({ label: "Could not display a browser frame." });
				decoding = false;
				decodeNext();
			};
			img.src = `data:image/jpeg;base64,${frame.data}`;
		};

		const disconnect = connectSessionSocket(`/ws/computers/${encodeURIComponent(agentId)}/screen`, {
			opened: (socket) => {
				wsRef.current = socket;
			},
			message: (ev) => {
				try {
					const msg: unknown = JSON.parse(ev.data);
					if (!Check(BrowserUpdateSchema, msg)) throw new Error("Invalid browser update");
					if (msg.type === "status") {
						updateComputerStatus(queryClient, msg.state);
					} else if (msg.type === "error") {
						setScreenError(msg.message);
					} else if (msg.type === "frame" && msg.data) {
						latestFrame = msg;
						decodeNext();
					}
				} catch {
					setScreenError({ label: "Could not read a browser update." });
				}
			},
			disconnected: () => {
				wsRef.current = null;
				latestFrame = null;
				setScreen("reconnecting");
				setUrlInput("");
				setScreenError(null);
			},
		});
		return () => {
			closed = true;
			disconnect();
			if (moveRafRef.current) {
				cancelAnimationFrame(moveRafRef.current);
				moveRafRef.current = 0;
			}
			pendingMoveRef.current = null;
			latestFrame = null;
			wsRef.current = null;
		};
	}, [agentId, queryClient]);

	const sendMsg = (payload: BrowserInput) => {
		if (wsRef.current?.readyState === WebSocket.OPEN) {
			wsRef.current.send(JSON.stringify(payload));
		}
	};

	const { point: toViewportCoords, gestures } = useScreenPointer(
		canvasRef,
		1280,
		800,
		isHuman && status.browserStatus !== "missing" && status.browserStatus !== "failed"
			? ({ x, y, delta, deltaX }) => sendMsg({ type: "wheel", x, y, deltaX, deltaY: delta })
			: undefined,
	);

	const handleNavigate = async (e: FormEvent) => {
		e.preventDefault();
		if (!urlInput.trim()) return;
		if (!isHuman && !(await onTakeControl("human"))) return;
		setScreenError(null);
		void api.navigateBrowser(agentId, urlInput.trim()).catch((err: unknown) => {
			setScreenError(err instanceof Error ? err.message : String(err));
		});
	};

	const keyModifiers = (e: KeyboardEvent<HTMLCanvasElement>) =>
		(e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

	const handleKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
		if (!isHuman) return;
		if (e.key === "Escape" && e.shiftKey) {
			e.currentTarget.blur();
			return;
		}
		if (shortcuts.local(e.nativeEvent)) return;
		e.preventDefault();
		const hasCommandMod = e.ctrlKey || e.metaKey || e.altKey;
		sendMsg({
			type: "key",
			action: "keyDown",
			key: e.key,
			code: e.code,
			...(!hasCommandMod && (e.key === "Enter" || e.key.length === 1) && { text: e.key === "Enter" ? "\r" : e.key }),
			modifiers: keyModifiers(e),
		});
	};

	const handleKeyUp = (e: KeyboardEvent<HTMLCanvasElement>) => {
		if (!isHuman || shortcuts.local(e.nativeEvent) || (e.key === "Escape" && e.shiftKey)) return;
		e.preventDefault();
		sendMsg({
			type: "key",
			action: "keyUp",
			key: e.key,
			code: e.code,
			modifiers: keyModifiers(e),
		});
	};

	function navigationButton(type: "back" | "forward" | "reload", label: string, icon: IconSvgElement) {
		return (
			<button
				aria-label={label}
				className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 cursor-pointer"
				disabled={!isHuman}
				onClick={() => sendMsg({ type })}
				type="button"
			>
				<HugeiconsIcon icon={icon} size={14} className={type === "reload" ? "" : "rtl:-scale-x-100"} />
			</button>
		);
	}

	return (
		<div className="flex h-full flex-col">
			<form className="flex items-center gap-1.5 border-b border-border px-2.5 py-2" onSubmit={handleNavigate}>
				{navigationButton("back", t("Back"), ArrowLeft01Icon)}
				{navigationButton("forward", t("Forward"), ArrowRight01Icon)}
				{navigationButton("reload", t("Reload"), RefreshIcon)}
				<div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-secondary/40 px-2.5 h-7 focus-within:ring-2 focus-within:ring-ring">
					<HugeiconsIcon className="text-muted-foreground shrink-0" icon={Globe02Icon} size={13} />
					<input
						className="w-full min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
						onBlur={() => {
							urlFocusedRef.current = false;
						}}
						onChange={(e) => setUrlInput(e.target.value)}
						onFocus={() => {
							urlFocusedRef.current = true;
						}}
						aria-label={t("Browser address")}
						disabled={screen !== "ready"}
						placeholder={t("Enter a public URL")}
						value={urlInput}
					/>
				</div>
			</form>

			{screenError && (
				<div
					role="alert"
					className="border-b border-destructive/20 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
				>
					{typeof screenError === "string" ? screenError : t(screenError.label)}
				</div>
			)}

			<div className="relative flex flex-1 items-center justify-center overflow-hidden bg-secondary/40 p-3 [container-type:size]">
				{status?.browserStatus === "missing" ? (
					<div className="max-w-xs text-center space-y-1">
						<p className="text-sm font-medium text-foreground">{t("No Chromium browser found")}</p>
						<p className="text-xs text-muted-foreground">
							{t(
								"Install Chromium or Google Chrome (or set TOME_BROWSER_PATH) to give tome a live browser screen.",
							)}
						</p>
					</div>
				) : status?.browserStatus === "failed" ? (
					<div className="max-w-xs space-y-2 text-center">
						<p className="text-sm font-medium">{t("Chromium couldn’t start")}</p>
						<button
							type="button"
							className="text-sm underline underline-offset-4"
							onClick={() => wsRef.current?.close()}
						>
							{t("Retry browser")}
						</button>
					</div>
				) : (
					<div className="relative w-full max-w-[160cqh] rounded-lg border border-border bg-card shadow-xs aspect-[16/10]">
						<canvas
							aria-label={t("Browser screen")}
							aria-description={t("Press Shift+Escape to leave the browser.")}
							aria-keyshortcuts="Shift+Escape"
							className={cn(
								"block size-full rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring",
								isHuman ? "touch-pinch-zoom cursor-pointer" : "cursor-default",
							)}
							{...gestures}
							height={800}
							onClick={(e) => {
								if (!isHuman) return;
								e.currentTarget.focus();
							}}
							onContextMenu={(e) => {
								if (isHuman) e.preventDefault();
							}}
							onKeyDown={handleKeyDown}
							onKeyUp={handleKeyUp}
							onMouseDown={(e) => {
								if (!isHuman) return;
								e.currentTarget.focus();
								const { x, y } = toViewportCoords(e);
								sendMsg({
									type: "mouse",
									action: "mousePressed",
									x,
									y,
									button: mouseButtons[e.button] ?? "none",
									buttons: e.buttons,
									clickCount: e.detail || 1,
								});
							}}
							onMouseMove={(e) => {
								if (!isHuman) return;
								const { x, y } = toViewportCoords(e);
								pendingMoveRef.current = { x, y, buttons: e.buttons };
								if (!moveRafRef.current) {
									moveRafRef.current = requestAnimationFrame(() => {
										moveRafRef.current = 0;
										const pending = pendingMoveRef.current;
										if (!pending) return;
										pendingMoveRef.current = null;
										sendMsg({
											type: "mouse",
											action: "mouseMoved",
											x: pending.x,
											y: pending.y,
											button: "none",
											buttons: pending.buttons,
											clickCount: 0,
										});
									});
								}
							}}
							onMouseUp={(e) => {
								if (!isHuman) return;
								const { x, y } = toViewportCoords(e);
								sendMsg({
									type: "mouse",
									action: "mouseReleased",
									x,
									y,
									button: mouseButtons[e.button] ?? "none",
									buttons: e.buttons,
									clickCount: e.detail || 1,
								});
							}}
							ref={canvasRef}
							tabIndex={isHuman && screen === "ready" ? 0 : -1}
							width={1280}
						/>
						{(screen !== "ready" || (!isHuman && status?.currentUrl === "about:blank")) && (
							<div
								role="status"
								className="absolute inset-0 flex flex-col items-center justify-center rounded-[inherit] bg-card text-center p-4"
							>
								<HugeiconsIcon className="mb-2 text-muted-foreground" icon={ComputerIcon} size={22} />
								<p className="text-xs font-medium text-foreground">
									{screen === "ready"
										? t("Browser ready")
										: screen === "reconnecting"
											? t("Reconnecting to browser…")
											: t("Connecting to browser…")}
								</p>
								{screen === "ready" && (
									<p className="mt-0.5 text-xs text-muted-foreground">
										{t("Ask the agent to open a page or enter an address above.")}
									</p>
								)}
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
}
