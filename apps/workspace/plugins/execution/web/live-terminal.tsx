import { TerminalUpdateSchema } from "@tome/shared";
import { Check } from "typebox/value";
import { RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useQuery } from "@tanstack/react-query";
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

export function LiveTerminalPane({ agentId, channelId }: { agentId: string; channelId: string }) {
	const containerRef = useRef<HTMLDivElement>(null);
	const { resolvedTheme } = useTheme();
	const resolvedThemeRef = useRef(resolvedTheme);
	resolvedThemeRef.current = resolvedTheme;
	const termRef = useRef<Terminal | null>(null);
	const [selected, select] = useState("");
	const { data: sessions = [] } = useQuery({
		queryKey: ["terminal-sessions", agentId, channelId],
		queryFn: () => api.terminals(agentId, channelId),
		refetchInterval: 4000,
	});
	const attached = sessions.includes(selected) ? selected : "";
	const [connected, setConnected] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (termRef.current) {
			termRef.current.options.theme = terminalTheme(resolvedTheme);
		}
	}, [resolvedTheme]);

	useEffect(() => {
		const el = containerRef.current;
		if (!el) return;

		const term = new Terminal({
			cursorBlink: true,
			fontSize: 13,
			fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
			theme: terminalTheme(resolvedThemeRef.current),
		});
		const fitAddon = new FitAddon();
		term.loadAddon(fitAddon);
		term.open(el);
		if (el.clientWidth > 0 && el.clientHeight > 0) {
			fitAddon.fit();
		}
		termRef.current = term;

		setConnected(false);
		let ws: WebSocket | null = null;

		const sendResize = () => {
			if (el.clientWidth <= 0 || el.clientHeight <= 0) return;
			fitAddon.fit();
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
			}
		};

		const dataDisposable = term.onData((data) => {
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: "input", data }));
			}
		});

		const ro = new ResizeObserver(() => sendResize());
		ro.observe(el);

		const disconnect = connectSessionSocket(
			`/ws/computers/${encodeURIComponent(agentId)}/terminal?channelId=${encodeURIComponent(channelId)}&session=${encodeURIComponent(attached)}`,
			{
				opened(socket) {
					ws = socket;
					setConnected(true);
					setError("");
					sendResize();
				},
				message: (ev) => {
					if (ev.data instanceof ArrayBuffer) {
						term.write(new Uint8Array(ev.data));
					} else if (typeof ev.data === "string") {
						try {
							const msg: unknown = JSON.parse(ev.data);
							if (!Check(TerminalUpdateSchema, msg)) throw new Error("Invalid terminal update");
							if (msg.type === "snapshot") {
								term.reset();
								term.write(msg.data);
							} else if (msg.type === "reset") {
								term.reset();
							}
						} catch {
							setError("Could not read a terminal update.");
						}
					}
				},
				disconnected() {
					ws = null;
					setConnected(false);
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
	}, [agentId, channelId, attached]);

	return (
		<div className="flex h-full flex-col">
			<div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
				<span className="inline-flex items-center gap-1.5">
					<span className={cn("size-2 rounded-full", connected ? "bg-success" : "bg-muted-foreground/40")} />
					{connected ? "Interactive shell ready" : "Connecting shell…"}
				</span>
				{sessions.length > 0 && (
					<select
						aria-label="Terminal session"
						className="max-w-40 rounded border border-border bg-background p-1"
						value={attached}
						onChange={(e) => select(e.target.value)}
					>
						<option value="">Your shell</option>
						{sessions.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
					</select>
				)}
				{!attached && (
					<Button
						onClick={async () => {
							setError("");
							try {
								await api.resetTerminal(agentId, channelId);
							} catch {
								setError("Could not reset the terminal. Try again.");
							}
						}}
						size="sm"
						variant="ghost"
					>
						<HugeiconsIcon icon={RefreshIcon} size={13} />
						<span>Reset</span>
					</Button>
				)}
			</div>
			{error && (
				<p role="alert" className="px-3 py-2 text-sm text-destructive">
					{error}
				</p>
			)}
			<div className="min-h-0 flex-1 overflow-hidden p-2 bg-card" ref={containerRef} />
		</div>
	);
}
