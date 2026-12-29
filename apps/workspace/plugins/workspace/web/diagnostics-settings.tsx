import { WorkerActivityView } from "./worker-activity";
import { useLabels, useLanguage } from "@/lib/language";
import { useMemo, useState } from "react";
import { DiagnosticsSchema, TraceListSchema, TraceEntriesSchema, type StepTiming } from "@tome/shared";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, PageSection, Switch } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

const path = "/api/diagnostics";
const key = ["diagnostics"];
function useClock(locale: string) {
	return useMemo(
		() =>
			new Intl.DateTimeFormat(locale, {
				hour: "2-digit",
				minute: "2-digit",
				second: "2-digit",
				hourCycle: "h23",
			}),
		[locale],
	);
}

function Timings({ entries, selected }: { entries: StepTiming[]; selected?: boolean }) {
	const { t, locale } = useLanguage();
	const clock = useClock(locale);

	const start = (item: StepTiming) => item.at - item.elapsedMs;
	const rows = selected ? entries.toSorted((a, b) => start(a) - start(b)) : entries;
	const first = rows[0];
	const from = first ? start(first) : 0;
	const grouped = selected && rows.every((item) => item.run === first?.run);
	const duration = selected && first ? Math.max(...rows.map((item) => item.at)) - from : 0;
	const scale = Math.max(1, selected ? duration : Math.max(...rows.map((item) => item.elapsedMs)));
	return (
		<>
			{selected && first && (
				<p className="text-xs text-muted-foreground tabular-nums">
					{duration.toLocaleString(locale)} {t("ms from first start to last finish")}
				</p>
			)}
			<ol
				// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users must be able to scroll the bounded list with arrow and page keys.
				tabIndex={0}
				aria-label={selected ? t("Selected trace") : t("Recent agent timings")}
				className="grid max-h-72 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 overflow-y-auto divide-y divide-border rounded-lg border border-border bg-card text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-ring"
			>
				{rows.map((item) => (
					<li
						key={item.span ?? `${item.run}-${item.step}-${item.at}-${item.attempt}`}
						className="col-span-full grid grid-cols-subgrid items-center gap-y-1 px-2 py-2 [overflow-wrap:anywhere]"
					>
						<time className="font-mono text-muted-foreground" dateTime={new Date(item.at).toISOString()}>
							{selected ? `+${(start(item) - from).toLocaleString(locale)} ms` : clock.format(item.at)}
						</time>
						<div className="flex flex-wrap items-center gap-x-2">
							<span className="font-medium">{t(item.activity)}</span>
							{item.attempt > 1 && (
								<span className="text-muted-foreground">{t("Try {number}", { number: item.attempt })}</span>
							)}
							{item.outcome === "error" && <span className="text-destructive">{t("Failed")}</span>}
						</div>
						<span className="font-mono">{item.elapsedMs.toLocaleString(locale)} ms</span>
						{!grouped && (
							<span className="text-muted-foreground font-mono" title={t("Run {run}", { run: item.run })}>
								<span className="sr-only">{t("Run")} </span>#{item.run.slice(0, 6)}
							</span>
						)}
						<div
							className={`relative h-1 overflow-hidden rounded-full bg-muted ${grouped ? "col-span-full" : "col-span-2"}`}
							aria-hidden="true"
						>
							<div
								className={`absolute inset-y-0 min-w-[2px] rounded-full ${item.outcome === "error" ? "bg-destructive" : "bg-foreground/65"}`}
								style={{
									left: selected ? `min(calc(100% - 2px),${(100 * (start(item) - from)) / scale}%)` : 0,
									width: `${(100 * item.elapsedMs) / scale}%`,
								}}
							/>
						</div>
					</li>
				))}
			</ol>
		</>
	);
}

export function TraceViewer({ channelId }: { channelId?: string }) {
	const { t, locale } = useLanguage();
	const clock = useClock(locale);

	const scope = channelId ? `channelId=${encodeURIComponent(channelId)}` : "";
	const route = `${path}/traces${scope ? `?${scope}` : ""}`;
	const traceKey = [...key, "traces", scope];
	const [chosen, select] = useState("");
	const list = useQuery({
		queryKey: traceKey,
		queryFn: ({ signal }) => requestData(TraceListSchema, route, { signal }),
		gcTime: 0,
		refetchInterval: 5000,
	});
	const entries = useQuery({
		queryKey: [...traceKey, chosen],
		queryFn: ({ signal }) =>
			requestData(TraceEntriesSchema, `${route}${scope ? "&" : "?"}trace=${chosen}`, { signal }),
		gcTime: 0,
		enabled: !!chosen,
		refetchInterval: 5000,
	});
	const failed = list.error ? list : entries.error ? entries : undefined;
	if (failed?.error)
		return (
			<p role="alert" className="text-sm text-destructive">
				{failed.error.message}{" "}
				<button
					type="button"
					className="text-foreground underline"
					disabled={failed.isFetching}
					onClick={() => void failed.refetch()}
				>
					{t("Retry")}
				</button>
			</p>
		);
	if (!list.data) return <p role="status">{t("Loading traces…")}</p>;
	if (channelId && list.data.length === 0)
		return (
			<p role="status" className="text-sm text-muted-foreground">
				{t("No timings for this chat. Turn on Local diagnostics in Settings before the next message.")}
			</p>
		);
	const picked = list.data.find((t) => t.trace === chosen);
	return (
		<div className="grid min-w-0 gap-2">
			<select
				className="h-10 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-sm"
				aria-label={t("Recorded trace")}
				value={chosen}
				onChange={(e) => select(e.currentTarget.value)}
			>
				<option value="">{t("Choose a trace")}</option>
				{list.data.map((trace) => (
					<option value={trace.trace} key={trace.trace}>
						{clock.format(trace.at)} · #{trace.trace.slice(0, 6)} ·{" "}
						{trace.steps === 1 ? t("1 step") : t("{count} steps", { count: trace.steps })}
					</option>
				))}
			</select>
			{chosen && !picked && <p role="status">{t("This trace has expired.")}</p>}
			{picked && (
				<>
					<p className="text-sm text-muted-foreground">
						{picked.elapsedMs.toLocaleString(locale)} {t("ms across steps ·")}{" "}
						{picked.retries === 1 ? t("1 retry") : t("{count} retries", { count: picked.retries })} ·{" "}
						{t("{count} failed", { count: picked.failures })}
					</p>
					{entries.data ? (
						<Timings entries={entries.data.toReversed()} selected key={chosen} />
					) : (
						<p role="status">{t("Loading steps…")}</p>
					)}
				</>
			)}
		</div>
	);
}
export function DiagnosticsSettings() {
	const t = useLabels();

	const [showTraces, setShowTraces] = useState(false);
	const client = useQueryClient();
	const action = useMutation({
		mutationFn: (change: boolean | "clear") =>
			requestData(
				DiagnosticsSchema,
				path,
				change === "clear" ? { method: "DELETE" } : { method: "PATCH", body: JSON.stringify({ enabled: change }) },
			),
		onMutate: () => client.cancelQueries({ queryKey: key }),
		onSuccess: (report) => {
			setShowTraces(false);
			client.setQueryData(key, report);
			client.removeQueries({ queryKey: [...key, "traces"] });
		},
		gcTime: 0,
	});
	const query = useQuery({
		queryKey: key,
		queryFn: ({ signal }) => requestData(DiagnosticsSchema, path, { signal }),
		retry: false,
		gcTime: 0,
		refetchInterval: (q) => (q.state.data?.enabled && !action.isPending ? 3000 : false),
	});
	const report = query.data;
	const error = action.error ?? query.error;
	return (
		<PageSection
			title={t("Local diagnostics")}
			description={t(
				"Save up to 1,000 step timings across all profiles for 24 hours on this host. Excludes messages and tool inputs. Turn off to erase timings.",
			)}
			action={
				<Switch
					ariaLabel={t("Record local diagnostics")}
					checked={report?.enabled ?? false}
					disabled={!report || action.isPending}
					onCheckedChange={(value) => action.mutate(value)}
				/>
			}
		>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error.message}
				</p>
			)}
			<WorkerActivityView />
			{report?.enabled &&
				(report.entries.length ? (
					<>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<Button
								variant="outline"
								aria-expanded={showTraces}
								onClick={() => setShowTraces((value) => !value)}
							>
								{showTraces ? t("Recent timings") : t("Inspect traces")}
							</Button>
							<Button disabled={action.isPending} onClick={() => action.mutate("clear")}>
								{t("Clear timings")}
							</Button>
						</div>
						{showTraces ? (
							<TraceViewer />
						) : (
							<>
								<p className="text-sm text-muted-foreground">
									{report.count === 1
										? t("Latest 1 of 1 step")
										: t("Latest {visible} of {count} steps", {
												visible: report.entries.length,
												count: report.count,
											})}
								</p>
								<Timings entries={report.entries} />
							</>
						)}
					</>
				) : (
					<p role="status" className="text-sm text-muted-foreground">
						{t("Recording. Timings appear as agent steps finish.")}
					</p>
				))}
		</PageSection>
	);
}
