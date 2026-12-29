import { useLabels } from "@/lib/language";
import { useMachineList } from "../../execution/web/machine-list";
import { AppFrameSchema, type PreviewDraft, type PreviewAction } from "@tome/shared";
import { Type } from "typebox";
import { usePreviewSize } from "./use-preview-size";
import { PreviewScreen, usePreviewFrame } from "./preview-screen";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import LivePreview from "./live-preview";
import { requestJson, requestData } from "@/lib/http-client";
import { useViewport } from "@/lib/use-viewport";
import { isPairedDevice } from "@/lib/session-token";
import { Button, Input } from "@/components/ui/primitives";

const retryDelay = 2500;

function readFrame(url: string, signal: AbortSignal) {
	return requestData(AppFrameSchema, url, { signal });
}

export default function AppPreview({
	channelId,
	draft,
	machine,
	onChange,
	busy,
}: {
	channelId: string;
	draft: PreviewDraft | null;
	machine?: string;
	onChange: (problem?: string) => void;
	busy: boolean;
}) {
	const t = useLabels();

	const entry = draft?.entry;
	const [choosing, choose] = useState<string>();
	const expanded = !!entry && choosing === entry;
	const path = `/api/channels/${encodeURIComponent(channelId)}/preview/app`;
	const paired = isPairedDevice();
	const narrow = useViewport() === "phone";
	const [running, run] = useState(false);
	const [request, setRequest] = useState<PreviewAction["action"]>();
	const loading = request !== undefined;
	const watching = running && request !== "stop";
	const [error, setError] = useState("");
	const [override, setOverride] = useState<{ entry: string | undefined; path: string }>();
	const [text, setText] = useState("");
	const [attempt, retry] = useState(0);
	const { frame, failure, interacting } = usePreviewFrame(watching ? path : "", readFrame, attempt);
	const { data, isError: forwardsFailed, refetch: refreshForwards } = useMachineList(!!machine && !running);
	const client = useQueryClient();
	const queryKey = ["preview-session", channelId];
	const session = useQuery({
		queryKey,
		staleTime: 0,
		queryFn: ({ signal }) => requestData(Type.Object({ active: Type.Boolean() }), `${path}?active=1`, { signal }),
		enabled: !running || !!failure,
		refetchInterval: (query) => ((paired && !running) || query.state.status === "error" ? retryDelay : false),
		retry: false,
	});
	useEffect(() => {
		if (!session.isSuccess || session.isFetching) return;
		if (!running && session.data.active) {
			setError("");
			run(true);
		}
		if (!watching || !failure) return;
		if (!session.data.active) {
			setError(failure);
			run(false);
			return;
		}
		// Session status can still be healthy while its frames are unavailable.
		const timer = window.setTimeout(() => retry((n) => n + 1), retryDelay);
		return () => window.clearTimeout(timer);
	}, [running, watching, failure, session.data, session.isFetching, session.isSuccess]);
	async function send(input: PreviewAction) {
		interacting();
		const start = input.action === "start" || input.action === "forward";
		const change = start || input.action === "stop";
		const pending = change || input.action === "text";
		if (pending) setRequest(input.action);
		setError("");
		try {
			const action: PreviewAction =
				start && narrow && window.innerHeight > window.innerWidth ? { ...input, viewport: "phone" } : input;
			await requestJson(path, { method: "POST", body: JSON.stringify(action) });
			if (change) {
				run(start);
				choose(undefined);
				setText("");
			} else if (input.action === "text") setText((value) => (value === input.text ? "" : value));
		} catch (e) {
			setError(e instanceof Error ? e.message : t("Could not open the app."));
			if (input.action === "forward") void refreshForwards();
			if (start) await client.resetQueries({ queryKey, exact: true });
		} finally {
			if (pending) setRequest(undefined);
		}
	}
	const { panel, retrySize } = usePreviewSize(!paired && watching ? frame : undefined, path);
	const phone = frame?.viewport === "phone";
	const file = override && override.entry === entry ? override.path : (entry ?? "package.json");
	const source = file.trim();
	const server = /(?:^|[\\/])package\.json$/.test(source);
	const canInsert = !!frame?.image && !!text && !loading;
	const problem = error || frame?.error;
	const notify = problem && (
		<div className="max-h-36 overflow-auto p-3 text-xs bg-muted/50">
			<p className="whitespace-pre-wrap break-words" role="alert">
				{problem}
			</p>
			<Button size="sm" variant="outline" onClick={() => onChange(problem)}>
				{t("Ask for a fix")}
			</Button>
		</div>
	);
	if (!running) {
		const local = !paired && !session.isError && !machine;
		const waiting = session.isError ? (
			<p role="status" className="p-3 text-xs text-muted-foreground">
				{t("Could not reach the preview. Retrying…")}
			</p>
		) : null;
		const editor = local && (
			<form
				className="space-y-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (source && !loading) void send({ action: "start", entry: source });
				}}
			>
				<div className="flex flex-wrap items-center gap-2">
					<Input
						aria-label={t("Project entry")}
						className="min-w-0 flex-1 basis-32 font-mono text-xs"
						placeholder={t("index.html or package.json")}
						value={file}
						maxLength={512}
						spellCheck={false}
						autoCapitalize="none"
						onChange={(event) => {
							setOverride({ entry, path: event.target.value });
							setError("");
						}}
					/>
					<Button size="sm" type="submit" disabled={loading || !source}>
						{loading ? t("Starting…") : t("Start preview")}
					</Button>
				</div>
				<p className="text-xs text-muted-foreground">
					{server ? (
						<>
							{t("Runs")} <code>npm run dev</code> {t("on the host.")}{" "}
						</>
					) : (
						`${t("Loads local scripts and assets.")} `
					)}
					{t("Only run code you trust.")}
				</p>
			</form>
		);
		if (draft && draft.filename.toLowerCase() !== "package.json") {
			return (
				<LivePreview
					key={draft.attachmentId ?? draft.entry ?? draft.filename}
					draft={draft}
					channelId={channelId}
					onChange={onChange}
					busy={busy}
					{...(local &&
						entry &&
						!draft.attachmentId && {
							run: {
								expanded,
								pending: loading,
								open: () => void send({ action: "start", entry }),
								toggle: () => {
									choose(expanded ? undefined : entry);
									setError("");
								},
							},
						})}
					options={
						<>
							{waiting}
							{expanded && local && !draft.attachmentId && <div className="shrink-0 px-3 pb-3">{editor}</div>}
							{notify}
						</>
					}
				/>
			);
		}
		if (waiting) return waiting;
		if (paired)
			return (
				<p role="status" className="p-3 text-xs text-muted-foreground">
					{t("Ask the agent to open Preview, or start it on the host.")}
				</p>
			);
		return (
			<div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-3 p-5">
				<div className="space-y-1">
					<h2 className="text-sm font-semibold">{t("Preview a project")}</h2>
					<p className="text-xs leading-relaxed text-muted-foreground">
						{machine
							? t(
									"Choose a port forwarded from {machine}. Manage ports in Settings → Plugins → Remote machines.",
									{ machine },
								)
							: t("Enter an HTML file or package.json relative to the project folder.")}
					</p>
				</div>
				{forwardsFailed ? (
					<div role="alert" className="flex flex-wrap items-center gap-2 text-xs">
						{t("SSH targets unavailable.")}
						<Button size="sm" variant="outline" onClick={() => void refreshForwards()}>
							{t("Retry")}
						</Button>
					</div>
				) : machine ? (
					<div className="flex flex-wrap gap-2">
						{data?.forwards
							.filter((f) => f.machine === machine)
							.map((f) => (
								<Button
									size="sm"
									disabled={loading}
									key={f.port}
									onClick={() => void send({ action: "forward", port: f.port })}
								>
									{t("Open {title}", { title: f.name || String(f.remote) })}
								</Button>
							))}
					</div>
				) : (
					editor
				)}
				{notify}
			</div>
		);
	}
	return (
		<section aria-label={t("Running app")} className="flex flex-col min-h-0 flex-1">
			<div className="flex flex-wrap gap-1 px-2 py-2 items-center border-b border-border">
				<span className="truncate text-xs flex-1 min-w-20">{frame?.title || t("Preview")}</span>
				<Button size="sm" variant="ghost" onClick={() => void send({ action: phone ? "desktop" : "phone" })}>
					{t(phone ? "Desktop" : "Phone")}
				</Button>
				<Button size="sm" variant="ghost" onClick={() => void send({ action: "reload" })}>
					{t("Reload")}
				</Button>
				<Button size="sm" variant="outline" disabled={loading} onClick={() => void send({ action: "stop" })}>
					{t("Stop")}
				</Button>
			</div>
			{notify}
			<div ref={panel} className="relative flex flex-1 min-h-0 p-2 justify-center items-start [container-type:size]">
				{retrySize && (
					<Button size="sm" className="absolute bottom-4 z-10" onClick={retrySize}>
						{t("Retry resize")}
					</Button>
				)}
				{frame ? (
					<PreviewScreen key={frame.viewportId} frame={frame} send={send} />
				) : (
					<p role="status">{failure ? t("Could not reach the preview. Retrying…") : t("Loading preview…")}</p>
				)}
			</div>
			<form
				className="flex shrink-0 items-center gap-2 border-t border-border p-2 md:pointer-fine:hidden"
				onSubmit={(event) => {
					event.preventDefault();
					if (canInsert && frame) void send({ action: "text", text, viewportId: frame.viewportId });
				}}
			>
				<Input
					className="h-11 min-w-0 text-base"
					aria-label={t("Text for preview")}
					maxLength={4096}
					value={text}
					onChange={(event) => setText(event.target.value)}
					placeholder={t("Tap a field, then type here")}
				/>
				<Button className="h-11" type="submit" disabled={!canInsert}>
					{t("Insert")}
				</Button>
			</form>
		</section>
	);
}
