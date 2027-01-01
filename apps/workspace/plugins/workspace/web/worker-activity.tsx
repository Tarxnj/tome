import { useMemo, useState, useSyncExternalStore } from "react";
import { PendingWorkView } from "./pending-work";
import { useLanguage, useLabels } from "@/lib/language";
import { Button } from "@/components/ui/primitives";
import { formatBytes } from "@/lib/display-format";
import { requestJson } from "@/lib/http-client";
import { bindReact } from "@tome/kit/react";
import { openHttpObject } from "@tome/kit/objects";
import { workerActivity, type WorkerActivity } from "@tome/shared";

const { useResource } = bindReact(useSyncExternalStore);
const phases = {
	running: "Running",
	starting: "Starting",
	queued: "Queued",
	idle: "Idle",
	stopping: "Stopping",
	recovering: "Recovering",
} as const;
type Worker = NonNullable<WorkerActivity["pool"]>["workers"][number];

function elapsed(ms: number, locale: string) {
	const sec = Math.max(0, ms) / 1000;
	const minutes = sec >= 60;
	return new Intl.NumberFormat(locale, {
		style: "unit",
		unit: minutes ? "minute" : "second",
		maximumFractionDigits: 1,
	}).format(minutes ? sec / 60 : sec);
}

function ProcessRow({ worker, report }: { worker?: Worker; report: WorkerActivity }) {
	const { t, locale } = useLanguage();
	const sample = worker ? worker.sample : report.host;
	const label = worker ? t("Session {id}", { id: String(worker.id) }) : t("Host process");
	const row = (
		<span className="inline-flex w-full min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
			<span className="font-medium">{label}</span>
			{worker && <span className="text-xs text-muted-foreground">{t(phases[worker.phase])}</span>}
			<span className="ms-auto text-xs tabular-nums">
				{sample
					? formatBytes(sample.rss)
					: worker?.phase === "queued"
						? elapsed(report.at - worker.since, locale)
						: "—"}
			</span>
		</span>
	);
	if (!sample) return <div className="flex py-2.5 ps-4">{row}</div>;
	return (
		<details>
			<summary className="flex cursor-pointer items-baseline gap-1 py-2.5 before:w-3 before:shrink-0 before:text-muted-foreground before:content-['▸'] in-open:before:content-['▾'] focus-visible:outline-2 focus-visible:outline-ring">
				{row}
			</summary>
			<dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 pb-3 ps-4 text-xs text-muted-foreground [&>dd]:text-end [&>dd]:tabular-nums">
				<dt>{t("Process ID")}</dt>
				<dd>{sample.pid}</dd>
				<dt>{t("Uptime")}</dt>
				<dd>{elapsed(sample.uptimeMs, locale)}</dd>
				<dt>{t("Total CPU time")}</dt>
				<dd>{elapsed(sample.cpuMs, locale)}</dd>
				<dt>{t("JavaScript heap")}</dt>
				<dd>{formatBytes(sample.heap)}</dd>
				{sample.heapTotal !== undefined && (
					<>
						<dt>{t("Allocated heap")}</dt>
						<dd>{formatBytes(sample.heapTotal)}</dd>
					</>
				)}
				{sample.external !== undefined && (
					<>
						<dt>{t("External memory")}</dt>
						<dd>{formatBytes(sample.external)}</dd>
					</>
				)}
				{sample.node && (
					<>
						<dt>Node.js</dt>
						<dd dir="ltr" className="max-w-40 [overflow-wrap:anywhere]">
							{[sample.node, sample.platform, sample.arch].filter(Boolean).join(" · ")}
						</dd>
					</>
				)}
			</dl>
		</details>
	);
}

function Processes() {
	const t = useLabels();
	const activity = useMemo(
		() => openHttpObject(workerActivity, requestJson, "/api/diagnostics/workers", { pollIntervalMs: 2000 }),
		[],
	);
	const state = useResource(activity);
	if (state.status === "loading") return <p role="status">{t("Loading…")}</p>;
	if (state.status === "unavailable")
		return (
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p role="status">{t("Worker activity unavailable.")}</p>
				<Button variant="outline" onClick={() => void activity.refresh()}>
					{t("Retry")}
				</Button>
			</div>
		);
	const { value } = state;
	const { pool } = value;
	return (
		<>
			<p className="text-xs text-muted-foreground">
				{pool
					? t("Up to {count} workers can run at once.", { count: pool.capacity })
					: t("Chats run in the host process.")}{" "}
				{t("Memory readings are live and aren’t saved.")}
			</p>
			{pool?.updating && <p role="status">{t("Updating worker extensions…")}</p>}
			<div className="divide-y divide-border">
				<ProcessRow report={value} />
				{pool?.workers.map((worker) => (
					<ProcessRow key={worker.id} worker={worker} report={value} />
				))}
			</div>
			{pool && !pool.workers.length && (
				<p className="text-xs text-muted-foreground">{t("No chat workers are running.")}</p>
			)}
		</>
	);
}

export function WorkerActivityView() {
	const t = useLabels();
	const [open, toggle] = useState(false);
	return (
		<div className="min-w-0 text-sm">
			<button
				type="button"
				className="flex min-h-10 w-full items-center gap-2 rounded-sm text-start font-medium focus-visible:outline-2 focus-visible:outline-ring"
				aria-expanded={open}
				onClick={() => toggle(!open)}
			>
				<span className="w-2 text-muted-foreground" aria-hidden="true">
					{open ? "▾" : "▸"}
				</span>
				{t("Live worker activity")}
			</button>
			{open && (
				<section className="min-w-0 ps-4" aria-label={t("Live worker activity")}>
					<Processes />
					<PendingWorkView />
				</section>
			)}
		</div>
	);
}
