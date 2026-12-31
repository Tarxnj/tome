import { useShortcuts } from "@/lib/use-shortcuts";
import { useLabels } from "@/lib/language";
import { ResponseError } from "@tome/kit/client";
import { TerminalUpdateSchema } from "@tome/shared";
import { Check } from "typebox/value";
import { RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/workspace-api";
import { connectSessionSocket } from "@/lib/session-socket";
import { useTheme } from "../../appearance/web/theme";
import { cn } from "@/lib/class-names";
import { Button } from "@/components/ui/primitives";

function terminalTheme(resolvedTheme: "light" | "dark") {
	return resolvedTheme === "dark"
		? {
				background: "#151921",
				foreground: "#e8edf5",
				cursor: "#a78bfa",
				selectionBackground: "#4c566a66",
			}
		: {
				background: "#ffffff",
				foreground: "#1e293b",
				cursor: "#6366f1",
				selectionBackground: "#c7d2fe88",
			};
}

export function LiveTerminalPane({
	agentId,
	channelId,
	remote,
}: {
	agentId: string;
	channelId: string;
	remote: boolean;
}) {
	const t = useLabels();
	const shortcuts = useShortcuts();
	const shortcutsRef = useRef(shortcuts);
	shortcutsRef.current = shortcuts;

	const containerRef = useRef<HTMLDivElement>(null);
	const { resolvedTheme } = useTheme();
	const resolvedThemeRef = useRef(resolvedTheme);
	resolvedThemeRef.current = resolvedTheme;
	const termRef = useRef<Terminal | null>(null);
	const [attached, select] = useState<string | null | undefined>(remote ? undefined : "");
	const {
		data: sessions = [],
		isPending,
		error,
	} = useQuery({
		queryKey: ["terminal-sessions", agentId, channelId],
		queryFn: () => api.terminals(agentId, channelId),
		refetchInterval: 4000,
	});
	const denied = error instanceof ResponseError && error.status === 403;
	const [status, setStatus] = useState<"connecting" | "live" | "disconnected" | "ended" | "revoked">("connecting");
	useEffect(() => {
		if (denied) {
			setStatus("revoked");
			return;
		}
		if (attached !== undefined || isPending) return;
		if (error) {
			setStatus("disconnected");
			return;
		}
		select(sessions.length ? null : "");
	}, [attached, isPending, error, sessions, denied]);
	const [lostOutput, setLostOutput] = useState(false);
	const [updateFailed, setUpdateFailed] = useState(false);
	const reset = useMutation({ mutationFn: () => api.resetTerminal(agentId, channelId) });

	useEffect(() => {
		if (termRef.current) {
			termRef.current.options.theme = terminalTheme(resolvedTheme);
		}
	}, [resolvedTheme]);

	useEffect(() => {
		const el = containerRef.current;
		if (!el || denied || typeof attached !== "string") return;

		const term = new Terminal({
			cursorBlink: true,
			disableStdin: true,
			fontSize: 13,
			fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
			theme: terminalTheme(resolvedThemeRef.current),
		});
		const fitAddon = new FitAddon();
		term.loadAddon(fitAddon);
		term.open(el);
		term.attachCustomKeyEventHandler((event) => !shortcutsRef.current.local(event));
		if (el.clientWidth > 0 && el.clientHeight > 0) {
			fitAddon.fit();
		}
		termRef.current = term;

		setStatus("connecting");
		let ws: WebSocket | null = null;

		const sendResize = () => {
			if (el.clientWidth <= 0 || el.clientHeight <= 0) return;
			fitAddon.fit();
			if (!term.options.disableStdin && ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
			}
		};

		const dataDisposable = term.onData((data) => {
			if (!term.options.disableStdin && ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: "input", data }));
			}
		});

		const ro = new ResizeObserver(() => sendResize());
		ro.observe(el);

		let instance = "";
		let offset = 0;
		setLostOutput(false);
		const disconnect = connectSessionSocket(
			() =>
				`/ws/computers/${encodeURIComponent(agentId)}/terminal?channelId=${encodeURIComponent(channelId)}&session=${encodeURIComponent(attached)}&stream=bytes&instance=${encodeURIComponent(instance)}&offset=${offset}`,
			{
				opened(socket, reconnected) {
					if (reconnected && !instance) term.reset();
					ws = socket;
					setUpdateFailed(false);
				},
				message: (ev) => {
					if (ev.data instanceof ArrayBuffer) {
						term.write(new Uint8Array(ev.data));
						if (instance) offset += ev.data.byteLength;
					} else if (typeof ev.data === "string") {
						try {
							const msg: unknown = JSON.parse(ev.data);
							if (!Check(TerminalUpdateSchema, msg)) throw new Error("Invalid terminal update");
							if (msg.type !== "ready") setUpdateFailed(false);
							if (msg.type === "ready") {
								term.options.disableStdin = false;
								setStatus("live");
								sendResize();
							} else if (msg.type === "ended" || msg.type === "revoked") {
								term.options.disableStdin = true;
								setStatus(msg.type);
								ws = null;
								disconnect();
							} else if (msg.type === "scrollback") {
								if (msg.end < msg.offset) throw new Error("Invalid terminal cursor");
								if (msg.id !== instance || msg.offset !== offset) {
									term.reset();
									setLostOutput(msg.skipped > 0);
								}
								instance = msg.id;
								offset = msg.offset;
							} else if (msg.type === "snapshot" || msg.type === "reset") {
								if (msg.type === "snapshot" || !instance) {
									offset = 0;
									instance = "";
								}
								term.reset();
								setLostOutput(false);
								if (msg.type === "snapshot") term.write(msg.data);
							}
						} catch {
							setUpdateFailed(true);
						}
					}
				},
				disconnected() {
					ws = null;
					term.options.disableStdin = true;
					setStatus("disconnected");
				},
			},
		);
		return () => {
			disconnect();
			ro.disconnect();
			dataDisposable.dispose();
			term.dispose();
			termRef.current = null;
		};
	}, [agentId, channelId, attached, denied]);

	return (
		<div className="flex h-full flex-col">
			<div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
				<span role="status" className="inline-flex items-center gap-1.5">
					<span
						className={cn("size-2 rounded-full", status === "live" ? "bg-success" : "bg-muted-foreground/40")}
					/>
					{attached === null && !denied
						? t("Choose a terminal")
						: {
								live: t("Interactive shell ready"),
								disconnected: t("Disconnected. Reconnecting…"),
								ended: t("Terminal ended"),
								revoked: t("Terminal access revoked"),
								connecting: t("Connecting shell…"),
							}[status]}
				</span>
				{(sessions.length > 0 || attached || attached === null) && (
					<select
						aria-label={t("Terminal session")}
						className="max-w-40 rounded border border-border bg-background p-1"
						value={attached ?? "-"}
						disabled={reset.isPending || denied}
						onChange={(e) => {
							reset.reset();
							select(e.target.value);
						}}
					>
						{attached === null && (
							<option value="-" disabled>
								{t("Terminal session")}
							</option>
						)}
						<option value="">{t("Your shell")}</option>
						{attached && !sessions.includes(attached) && (
							<option value={attached} disabled>
								{attached}
							</option>
						)}
						{sessions.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
					</select>
				)}
				{attached === "" && (
					<Button disabled={reset.isPending || denied} onClick={() => reset.mutate()} size="sm" variant="ghost">
						<HugeiconsIcon icon={RefreshIcon} size={13} />
						<span>{t("Reset")}</span>
					</Button>
				)}
			</div>
			{lostOutput && (
				<p role="status" className="px-3 py-1 text-xs text-muted-foreground">
					{t("Some older terminal output is no longer available.")}
				</p>
			)}
			{updateFailed && (
				<p role="alert" className="px-3 py-2 text-sm text-destructive">
					{t("Could not read a terminal update.")}
				</p>
			)}
			{reset.isError && (
				<p role="alert" className="px-3 py-2 text-sm text-destructive">
					{t("Could not reset the terminal. Try again.")}
				</p>
			)}
			<div className="min-h-0 flex-1 overflow-hidden p-2 bg-card" ref={containerRef} />
		</div>
	);
}
