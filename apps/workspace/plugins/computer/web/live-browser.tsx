import { Check } from "typebox/value";
import { BrowserUpdateSchema, type BrowserInput, type ComputerControlState } from "@tome/shared";
import { ArrowLeft01Icon, ArrowRight01Icon, ComputerIcon, Globe02Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import {
	type FormEvent,
	type KeyboardEvent,
	type MouseEvent,
	type WheelEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import { api } from "@/lib/workspace-api";
import { connectSessionSocket } from "@/lib/session-socket";
import { cn } from "@/lib/class-names";
import { updateComputerStatus } from "@/lib/server-events";

function mapMouseButton(button: number): "left" | "middle" | "right" | "none" {
	if (button === 0) return "left";
	if (button === 1) return "middle";
	if (button === 2) return "right";
	return "none";
}

export function LiveScreenPane({
	agentId,
	status,
	onTakeControl,
}: {
	agentId: string;
	status: ComputerControlState | undefined;
	onTakeControl: (holder: "agent" | "human") => Promise<boolean>;
}) {
	const queryClient = useQueryClient();
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const wsRef = useRef<WebSocket | null>(null);
	const urlFocusedRef = useRef(false);
	const moveRafRef = useRef<number>(0);
	const pendingMoveRef = useRef<{ x: number; y: number; buttons: number } | null>(null);
	const [urlInput, setUrlInput] = useState("");
	const [screen, setScreen] = useState<"connecting" | "reconnecting" | "ready">("connecting");
	const [screenError, setScreenError] = useState<string | null>(null);
	const isHuman = status?.holder === "human";

	// biome-ignore lint/correctness/useExhaustiveDependencies: Switching workspaces resets this workspace-specific view.
	useEffect(() => {
		setScreen("connecting");
		setScreenError(null);
		setUrlInput("");
	}, [agentId]);

	useEffect(() => {
		if (!urlFocusedRef.current && status?.currentUrl && status.currentUrl !== "about:blank") {
			setUrlInput(status.currentUrl);
		}
	}, [status?.currentUrl]);

	useEffect(() => {
		let closed = false;
		let decoding = false;
		let latestFrame: string | null = null;

		const decodeNext = (): void => {
			if (closed || decoding) return;
			const nextData = latestFrame;
			if (!nextData) return;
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
					setScreen("ready");
				}
				decodeNext();
			};
			img.onerror = () => {
				if (!closed && source === wsRef.current) setScreenError("Could not display a browser frame.");
				decoding = false;
				decodeNext();
			};
			img.src = `data:image/jpeg;base64,${nextData}`;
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
						setScreenError(null);
						if (!urlFocusedRef.current && msg.url && msg.url !== "about:blank") {
							setUrlInput(msg.url);
						}
						latestFrame = msg.data;
						decodeNext();
					}
				} catch {
					setScreenError("Could not read a browser update.");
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

	const toViewportCoords = (e: MouseEvent<HTMLCanvasElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		const x = Math.round(((e.clientX - rect.left) / rect.width) * 1280);
		const y = Math.round(((e.clientY - rect.top) / rect.height) * 800);
		return { x, y };
	};

	const handleNavigate = async (e: FormEvent) => {
		e.preventDefault();
		if (!urlInput.trim()) return;
		if (!isHuman && !(await onTakeControl("human"))) return;
		setScreenError(null);
		void api.navigateBrowser(agentId, urlInput.trim()).catch((err: unknown) => {
			setScreenError(err instanceof Error ? err.message : String(err));
		});
	};

	const handleWheel = (e: WheelEvent<HTMLCanvasElement>) => {
		if (!isHuman) return;
		const { x, y } = toViewportCoords(e);
		sendMsg({ type: "wheel", x, y, deltaX: e.deltaX, deltaY: e.deltaY });
	};

	const keyModifiers = (e: KeyboardEvent<HTMLCanvasElement>) =>
		(e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

	const handleKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
		if (!isHuman) return;
		if (e.key === "Escape" && e.shiftKey) {
			e.currentTarget.blur();
			return;
		}
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
			return;
		}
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
		if (!isHuman) return;
		e.preventDefault();
		sendMsg({
			type: "key",
			action: "keyUp",
			key: e.key,
			code: e.code,
			modifiers: keyModifiers(e),
		});
	};

	return (
		<div className="flex h-full flex-col">
			<form className="flex items-center gap-1.5 border-b border-border px-2.5 py-2" onSubmit={handleNavigate}>
				<button
					aria-label="Back"
					className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 cursor-pointer"
					disabled={!isHuman}
					onClick={() => sendMsg({ type: "back" })}
					type="button"
				>
					<HugeiconsIcon icon={ArrowLeft01Icon} size={14} />
				</button>
				<button
					aria-label="Forward"
					className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 cursor-pointer"
					disabled={!isHuman}
					onClick={() => sendMsg({ type: "forward" })}
					type="button"
				>
					<HugeiconsIcon icon={ArrowRight01Icon} size={14} />
				</button>
				<button
					aria-label="Reload"
					className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 cursor-pointer"
					disabled={!isHuman}
					onClick={() => sendMsg({ type: "reload" })}
					type="button"
				>
					<HugeiconsIcon icon={RefreshIcon} size={14} />
				</button>
				<div className="flex flex-1 items-center gap-1.5 rounded-md border border-input bg-secondary/40 px-2.5 h-7">
					<HugeiconsIcon className="text-muted-foreground shrink-0" icon={Globe02Icon} size={13} />
					<input
						className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
						onBlur={() => {
							urlFocusedRef.current = false;
						}}
						onChange={(e) => setUrlInput(e.target.value)}
						onFocus={() => {
							urlFocusedRef.current = true;
						}}
						aria-label="Browser address"
						disabled={screen !== "ready"}
						placeholder="Enter a public URL (e.g. https://example.com)…"
						value={urlInput}
					/>
				</div>
			</form>

			{screenError && (
				<div className="border-b border-destructive/20 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
					{screenError}
				</div>
			)}

			<div className="relative flex flex-1 items-center justify-center overflow-hidden bg-secondary/40 p-3">
				{status?.browserStatus === "missing" ? (
					<div className="max-w-xs text-center space-y-1">
						<p className="text-sm font-medium text-foreground">No Chromium browser found</p>
						<p className="text-xs text-muted-foreground">
							Install Chromium or Google Chrome (or set TOME_BROWSER_PATH) to give tome a live browser screen.
						</p>
					</div>
				) : status?.browserStatus === "failed" ? (
					<div className="max-w-xs space-y-2 text-center">
						<p className="text-sm font-medium">Chromium couldn’t start</p>
						<button
							type="button"
							className="text-sm underline underline-offset-4"
							onClick={() => wsRef.current?.close()}
						>
							Retry browser
						</button>
					</div>
				) : (
					<div className="relative w-full overflow-hidden rounded-lg border border-border bg-card shadow-xs aspect-[16/10]">
						<canvas
							className={cn("block size-full outline-none", isHuman ? "cursor-pointer" : "cursor-default")}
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
									button: mapMouseButton(e.button),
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
									button: mapMouseButton(e.button),
									buttons: e.buttons,
									clickCount: e.detail || 1,
								});
							}}
							onWheel={handleWheel}
							ref={canvasRef}
							tabIndex={0}
							width={1280}
						/>
						{(screen !== "ready" || (!isHuman && status?.currentUrl === "about:blank")) && (
							<div
								role="status"
								className="absolute inset-0 flex flex-col items-center justify-center bg-card text-center p-4"
							>
								<HugeiconsIcon className="mb-2 text-muted-foreground" icon={ComputerIcon} size={22} />
								<p className="text-xs font-medium text-foreground">
									{screen === "ready"
										? "Browser ready"
										: screen === "reconnecting"
											? "Reconnecting to browser…"
											: "Connecting to browser…"}
								</p>
								{screen === "ready" && (
									<p className="mt-0.5 text-xs text-muted-foreground">
										Ask the agent to open a page or enter an address above.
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
