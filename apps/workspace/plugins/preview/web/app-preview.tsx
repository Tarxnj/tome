import { AppFrameSchema, MachineListSchema } from "@tome/shared";
import { Type } from "typebox";
import { PreviewScreen, usePreviewFrame } from "./preview-screen";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PreviewAction } from "@tome/shared";
import { requestJson, requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { Button, Input } from "@/components/ui/primitives";

function readFrame(url: string, signal: AbortSignal) {
	return requestData(AppFrameSchema, url, { signal });
}

export default function AppPreview({
	channelId,
	entry,
	machine,
	onError,
	children,
}: {
	channelId: string;
	entry?: string;
	machine?: string;
	onError: (message: string) => void;
	children: ReactNode;
}) {
	const path = `/api/channels/${encodeURIComponent(channelId)}/preview/app`;
	const paired = isPairedDevice();
	const [running, run] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [file, setFile] = useState("");
	const { frame, failure } = usePreviewFrame(running ? path : "", readFrame);
	const { data } = useQuery({
		queryKey: ["machine-previews"],
		queryFn: () => requestData(MachineListSchema, "/api/machines"),
		enabled: !!machine && !running && !paired,
		retry: false,
	});
	const session = useQuery({
		queryKey: ["preview-session", channelId],
		staleTime: 0,
		queryFn: ({ signal }) => requestData(Type.Object({ active: Type.Boolean() }), `${path}?active=1`, { signal }),
		enabled: !running,
		refetchInterval: paired ? 2500 : false,
		retry: false,
	});
	useEffect(() => {
		if (session.data?.active && !session.isFetching) {
			setError("");
			run(true);
		}
	}, [session.data, session.isFetching]);
	useEffect(() => {
		if (failure) {
			setError(failure);
			run(false);
		}
	}, [failure]);
	async function send(input: PreviewAction) {
		const start = input.action === "start" || input.action === "forward";
		if (start || input.action === "stop") setLoading(true);
		setError("");
		try {
			await requestJson(path, { method: "POST", body: JSON.stringify(input) });
			if (start || input.action === "stop") {
				run(start);
			}
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not open the app.");
		} finally {
			setLoading(false);
		}
	}
	const source = file.trim() || entry || "index.html";
	const server = source.endsWith("package.json");
	const problem = error || frame?.error;
	const notify = problem && (
		<div className="max-h-36 overflow-auto p-3 text-xs bg-muted/50">
			<p className="whitespace-pre-wrap break-words" role="alert">
				{problem}
			</p>
			<Button size="sm" variant="outline" onClick={() => onError(problem)}>
				Ask for a fix
			</Button>
		</div>
	);
	if (paired && !running)
		return (
			<>
				{(!children || session.isError) && (
					<p role="status" className="p-3 text-xs text-muted-foreground">
						{session.isError
							? "Could not reach the preview. Retrying…"
							: "Ask the agent to open Live Preview, or start it on the host."}
					</p>
				)}
				{children}
			</>
		);
	if (!running) {
		const controls = (
			<>
				<div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border text-xs">
					{!children && <h2 className="w-full font-semibold text-sm">Live Preview</h2>}
					{machine ? (
						<>
							{data?.forwards
								.filter((f) => f.machine === machine)
								.map((f) => (
									<Button
										size="sm"
										disabled={loading}
										key={f.port}
										onClick={() => void send({ action: "forward", port: f.port })}
									>
										Open {f.name || f.remote}
									</Button>
								))}
							<p>Forward the app port for {machine} in Settings → Plugins → Remote machines.</p>
						</>
					) : (
						<>
							<Input
								aria-label="Project entry"
								placeholder={entry || "index.html"}
								value={file}
								onChange={(e) => setFile(e.target.value)}
							/>
							<p className="text-muted-foreground">
								Choose an HTML page with local assets or the project’s package.json.
							</p>
							{server && (
								<p className="w-full text-muted-foreground">
									Runs npm run dev on the host. Only start a project you trust.
								</p>
							)}
							<Button size="sm" disabled={loading} onClick={() => void send({ action: "start", entry: source })}>
								{loading ? "Starting…" : server ? "Start development server" : "Run as app"}
							</Button>
						</>
					)}
				</div>
				{notify}
			</>
		);
		if (!children || machine)
			return (
				<>
					{controls}
					{children}
				</>
			);
		return (
			<>
				{children}
				<details className="shrink-0 max-h-[50%] overflow-y-auto border-t border-border">
					<summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground">
						Website options
					</summary>
					{controls}
				</details>
			</>
		);
	}
	return (
		<section aria-label="Running app" className="flex flex-col min-h-0 flex-1">
			<div className="flex flex-wrap gap-1 px-2 py-2 items-center border-b border-border">
				<span className="truncate text-xs flex-1 min-w-20">{frame?.title || "Live Preview"}</span>
				<Button
					size="sm"
					variant="ghost"
					onClick={() => void send({ action: frame?.width === 390 ? "desktop" : "phone" })}
				>
					{frame?.width === 390 ? "Desktop" : "Phone"}
				</Button>
				<Button size="sm" variant="ghost" onClick={() => void send({ action: "reload" })}>
					Reload
				</Button>
				<Button size="sm" variant="outline" disabled={loading} onClick={() => void send({ action: "stop" })}>
					Stop
				</Button>
			</div>
			{notify}
			<div className="flex flex-1 min-h-0 overflow-auto p-2 justify-center items-start">
				{frame?.image ? <PreviewScreen frame={frame} send={send} /> : <p role="status">Loading preview…</p>}
			</div>
		</section>
	);
}
