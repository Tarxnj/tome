import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PendingWorkSchema, type PendingTask, type TaskPage, type PendingWait } from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { formatBytes } from "@/lib/display-format";
import { requestData } from "@/lib/http-client";
import { useLabels, usePluginMessages } from "@/lib/language";

function TaskList({
	tasks,
	inspect,
	focus,
}: {
	tasks: PendingTask[];
	inspect: (target: TaskPage) => void;
	focus: string | undefined;
}) {
	const prefix = useId();
	const t = useLabels();
	const { text, locale } = usePluginMessages("pending");
	const clock = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });
	const reason = (wait: PendingWait) => text(wait.kind === "retry" ? "retryWait" : wait.kind);
	const status = (task: PendingTask) => (task.waits[0] ? reason(task.waits[0]) : text(task.status));
	const byId = new Map(tasks.map((task) => [task.id, task]));
	function related(id: string, child = false) {
		const target = byId.get(id);

		const control = prefix + id;
		return (
			<button
				type="button"
				key={id}
				aria-controls={target ? control : undefined}
				className="flex min-h-9 w-full flex-wrap items-center gap-x-2 rounded-md px-2 py-1 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
				onClick={() => {
					if (!target) {
						inspect({ focus: id });
						return;
					}
					const panel = document.getElementById(control);
					if (panel instanceof HTMLDetailsElement) {
						panel.open = true;
						const summary = panel.querySelector("summary");
						summary?.focus();
						summary?.scrollIntoView({ block: "nearest" });
					}
				}}
			>
				<span className="underline underline-offset-4">{target ? status(target) : text("view")}</span>
				<span className="font-mono text-muted-foreground">
					{child && `${text("childWait")} `}#{id}
				</span>
			</button>
		);
	}
	return (
		<ul
			aria-label={text("title")}
			className="max-h-96 min-w-0 overflow-y-auto divide-y divide-border rounded-md border border-border bg-card"
		>
			{tasks.map((task) => {
				const nextWait = task.nextWait;
				const stepBefore = task.journal?.nextBefore;
				const otherChildren = task.children.filter((id) => !task.dependencies.includes(id));
				return (
					<li key={task.id} className="min-w-0">
						<details id={prefix + task.id} open={task.id === focus || undefined}>
							<summary className="cursor-pointer py-3 px-2 focus-visible:outline-2 focus-visible:outline-ring [overflow-wrap:anywhere]">
								<span className={task.waits[0]?.kind === "approval" ? "text-warning" : "font-medium"}>
									{status(task)}
								</span>
								{task.checkpointWarning && <span className="ms-2 text-warning">{text("possibleLoop")}</span>}
								<span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
									<span className="font-mono">{text("task", { id: task.id })}</span>
									<span>{text("chat", { id: task.channelId })}</span>
								</span>
							</summary>
							<div className="grid min-w-0 gap-3 px-2 pb-3 text-xs">
								{task.checkpointWarning && (
									<p className="pt-2 leading-normal [overflow-wrap:anywhere]">
										{text("sameCheckpoint", {
											first: task.checkpointWarning.firstStep.toLocaleString(locale),
											last: task.checkpointWarning.lastStep.toLocaleString(locale),
										})}
									</p>
								)}
								<dl className="grid min-w-0 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)] [&>dt]:text-muted-foreground [&>dd]:[overflow-wrap:anywhere]">
									<dt>{text("state")}</dt>
									<dd>{text(task.status)}</dd>
									<dt>{text("profile")}</dt>
									<dd>{task.profileId}</dd>
									<dt>{text("workspace")}</dt>
									<dd>{task.agentId}</dd>
									{task.parent && (
										<>
											<dt>{text("parent")}</dt>
											<dd>{related(task.parent)}</dd>
										</>
									)}
									{!!otherChildren.length && (
										<>
											<dt>{text("child")}</dt>
											<dd>{otherChildren.map((id) => related(id))}</dd>
										</>
									)}
									{!!task.dependencies.length && (
										<>
											<dt>{text("dependencies")}</dt>
											<dd>{task.dependencies.map((id) => related(id, task.children.includes(id)))}</dd>
										</>
									)}
									{task.lastStep && (
										<>
											<dt>{text("saved")}</dt>
											<dd className="font-mono">#{task.lastStep}</dd>
										</>
									)}
									<dt>{text("totalSteps")}</dt>
									<dd>
										{task.steps.toLocaleString(locale)}
										{task.lastActivity && ` · ${t(task.lastActivity)}`}
									</dd>
									{task.startedAt !== undefined && (
										<>
											<dt>{text("created")}</dt>
											<dd>{clock.format(task.startedAt)}</dd>
										</>
									)}
									{task.leaseUntil !== undefined && (
										<>
											<dt>{text("lease")}</dt>
											<dd>{clock.format(task.leaseUntil)}</dd>
										</>
									)}
									{!!task.reclaims && (
										<>
											<dt>{text("reclaims")}</dt>
											<dd>{task.reclaims.toLocaleString(locale)}</dd>
										</>
									)}
									<dt>{text("changed")}</dt>
									<dd>
										<time dateTime={new Date(task.updatedAt).toISOString()}>
											{clock.format(task.updatedAt)}
										</time>
									</dd>
								</dl>
								{task.journal ? (
									<>
										<ol aria-label={text("totalSteps")} className="divide-y divide-border">
											{task.journal.entries.map((entry) => (
												<li
													key={entry.id}
													className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 tabular-nums"
												>
													<span className="min-w-16 font-medium">{t(entry.activity)}</span>
													<span className="font-mono text-muted-foreground">#{entry.id}</span>
													<time dateTime={new Date(entry.at).toISOString()} className="ms-auto">
														{clock.format(entry.at)}
													</time>
													<span
														className={
															entry.outcome === "error" ? "text-destructive" : "text-muted-foreground"
														}
													>
														{entry.outcome === "error" ? t("Failed") : t("Saved")}
													</span>
												</li>
											))}
										</ol>
										{stepBefore && (
											<Button
												variant="outline"
												className="justify-self-start"
												onClick={() => inspect({ focus: task.id, stepBefore })}
											>
												{text("earlierSteps")}
											</Button>
										)}
									</>
								) : (
									task.steps > 0 && (
										<Button
											variant="outline"
											className="justify-self-start"
											onClick={() => inspect({ focus: task.id })}
										>
											{text("inspectSteps")}
										</Button>
									)
								)}
								{task.hasMoreLinks && (
									<Button
										variant="outline"
										className="justify-self-start"
										onClick={() => inspect({ related: task.id })}
									>
										{text("links")}
									</Button>
								)}
								{task.waits.map((wait, index) => (
									<div
										key={`${wait.kind}-${wait.step ?? index}`}
										className="border-s-2 border-border ps-3 [overflow-wrap:anywhere]"
									>
										<p className="font-medium">{reason(wait)}</p>
										{wait.step && (
											<p className="text-muted-foreground">
												{text("step")} <span className="font-mono">#{wait.step}</span>
											</p>
										)}
										{wait.at !== undefined && (
											<p>
												<time dateTime={new Date(wait.at).toISOString()}>
													{text(
														wait.kind === "signal"
															? "deadline"
															: wait.kind === "retry"
																? "retryAt"
																: "wake",
														{
															time: clock.format(wait.at),
														},
													)}
												</time>
											</p>
										)}
									</div>
								))}
								{nextWait && (
									<Button
										variant="outline"
										className="justify-self-start"
										onClick={() => inspect({ focus: task.id, waitFrom: nextWait })}
									>
										{text("moreWaits")}
									</Button>
								)}
								<a
									href={`/channel/${encodeURIComponent(task.channelId)}`}
									className="w-fit rounded-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
								>
									{text("open")}
								</a>
							</div>
						</details>
					</li>
				);
			})}
		</ul>
	);
}

export function PendingWorkView() {
	const { text, locale } = usePluginMessages("pending");
	const [trail, setTrail] = useState<TaskPage[]>([]);
	const page = trail.at(-1) ?? {};
	const inspect = (next: TaskPage) => setTrail((previous) => [...previous, next]);
	const params = new URLSearchParams(page);
	const query = useQuery({
		queryKey: ["pending-work", page],
		queryFn: ({ signal }) =>
			requestData(PendingWorkSchema, `/api/diagnostics/tasks${params.size ? `?${params}` : ""}`, { signal }),
		gcTime: 0,
		retry: false,
		refetchInterval: 2000,
	});
	const { summary, nextAfter } = query.data ?? {};
	return (
		<section aria-label={text("title")} className="mt-4 grid min-w-0 gap-2 border-t border-border pt-4" lang={locale}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="font-medium">{text("title")}</h3>
				<Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
					{text(query.isError ? "retry" : "refresh")}
				</Button>
			</div>
			<p className="text-xs text-muted-foreground">{text("hint")}</p>
			{summary && (
				<dl aria-label={text("overview")} className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
					{(["running", "queued", "suspended", "completing", "database", "wal"] as const).map((key) => {
						const value =
							key === "database" ? summary.databaseBytes : key === "wal" ? summary.walBytes : summary[key];
						return (
							value !== undefined && (
								<div key={key} className="flex min-w-0 flex-wrap justify-between gap-x-1">
									<dt className="text-muted-foreground">{text(key)}</dt>
									<dd className="tabular-nums">
										{key === "database" || key === "wal" ? formatBytes(value) : value.toLocaleString(locale)}
									</dd>
								</div>
							)
						);
					})}
				</dl>
			)}
			{!!trail.length && (
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" onClick={() => setTrail((items) => items.slice(0, -1))}>
						{text("back")}
					</Button>
					{trail.length > 1 && (
						<Button variant="outline" onClick={() => setTrail([])}>
							{text("all")}
						</Button>
					)}
				</div>
			)}
			{query.isError ? (
				<p role="alert">{text("error")}</p>
			) : !query.data ? (
				<p role="status">{text("loading")}</p>
			) : (
				<>
					{!query.data.tasks.length ? (
						<p role="status" className="text-xs text-muted-foreground">
							{text(page.focus ? "closed" : trail.length ? "none" : "empty")}
						</p>
					) : (
						<TaskList tasks={query.data.tasks} inspect={inspect} focus={page.focus} />
					)}
					{nextAfter && (
						<Button
							variant="outline"
							className="justify-self-start"
							onClick={() => inspect({ ...page, after: nextAfter })}
						>
							{text("next")}
						</Button>
					)}
					{query.data.truncated && !nextAfter && (
						<p role="status" className="text-xs text-muted-foreground">
							{text("limited")}
						</p>
					)}
					<p className="text-xs text-muted-foreground tabular-nums">
						{text("checked", {
							time: new Intl.DateTimeFormat(locale, { timeStyle: "medium" }).format(query.data.at),
						})}
					</p>
				</>
			)}
		</section>
	);
}
