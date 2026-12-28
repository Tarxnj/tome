import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { PendingWorkSchema, type PendingTask, type PendingWait } from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { useMessages } from "@/lib/language";

const catalog = {
	language: "en",
	messages: {
		title: "Live chat tasks",
		loading: "Loading tasks…",
		error: "Task inspection unavailable.",
		retry: "Retry tasks",
		refresh: "Refresh tasks",
		empty: "No active chat tasks.",
		task: "Task #{id}",
		chat: "Chat {id}",
		open: "Open chat",
		checked: "Checked {time}",
		hint: "Updates every 2 seconds. Expand a task and select a dependency to see what’s holding it up.",
		limited: "Some tasks or dependencies are omitted to keep this view small.",
		queued: "Queued",
		running: "Running",
		suspended: "Suspended",
		completing: "Finishing",
		approval: "Needs approval",
		signal: "Waiting for a signal",
		timer: "Waiting for a timer",
		children: "Waiting for tasks",
		retryWait: "Waiting to retry",
		worker: "Waiting for a compatible worker",
		capacity: "Waiting for capacity",
		unknown: "Wait reason unavailable",
		profile: "Profile",
		workspace: "Workspace",
		childWait: "Child task",
		state: "Status",
		parent: "Parent task",
		child: "Child tasks",
		dependencies: "Waiting on tasks",
		step: "Waiting step",
		saved: "Last saved step",
		changed: "Task updated",
		deadline: "Signal deadline {time}",
		wake: "Timer at {time}",
		retryAt: "Retry at {time}",
	},
	translations: {
		fr: {
			title: "Tâches en cours",
			loading: "Chargement des tâches…",
			error: "Inspection des tâches indisponible.",
			retry: "Réessayer les tâches",
			refresh: "Actualiser les tâches",
			empty: "Aucune tâche de discussion en cours.",
			task: "Tâche nº {id}",
			chat: "Discussion {id}",
			open: "Ouvrir la discussion",
			checked: "Vérifié à {time}",
			hint: "Actualisation toutes les 2 secondes. Développez une tâche et sélectionnez une dépendance pour examiner le blocage.",
			limited: "Certaines tâches ou dépendances sont omises pour limiter la taille de cette vue.",
			queued: "En file",
			running: "En cours",
			suspended: "En pause",
			completing: "Finalisation",
			approval: "Approbation requise",
			signal: "En attente d’un signal",
			timer: "En attente d’une minuterie",
			children: "En attente de tâches",
			retryWait: "Nouvelle tentative en attente",
			worker: "En attente d’un processus compatible",
			capacity: "En attente de capacité",
			unknown: "Motif d’attente indisponible",
			profile: "Profil",
			workspace: "Espace de travail",
			childWait: "Tâche enfant",
			state: "État",
			parent: "Tâche parente",
			child: "Tâches enfants",
			dependencies: "Tâches attendues",
			step: "Étape en attente",
			saved: "Dernière étape enregistrée",
			changed: "Tâche mise à jour",
			deadline: "Échéance du signal : {time}",
			wake: "Minuterie : {time}",
			retryAt: "Nouvelle tentative : {time}",
		},
	},
} as const;

function TaskList({ tasks }: { tasks: PendingTask[] }) {
	const prefix = useId();
	const { text, locale } = useMessages(catalog);
	const clock = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });
	const reason = (wait: PendingWait) => text(wait.kind === "retry" ? "retryWait" : wait.kind);
	const status = (task: PendingTask) => (task.waits[0] ? reason(task.waits[0]) : text(task.status));
	const byId = new Map(tasks.map((task) => [task.id, task]));
	function related(id: string, child = false) {
		const target = byId.get(id);
		if (!target) return null;
		const control = prefix + id;
		return (
			<button
				type="button"
				key={id}
				aria-controls={control}
				className="flex min-h-9 w-full flex-wrap items-center gap-x-2 rounded-md px-2 py-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
				onClick={() => {
					const panel = document.getElementById(control);
					if (panel instanceof HTMLDetailsElement) {
						panel.open = true;
						const summary = panel.querySelector("summary");
						summary?.focus();
						summary?.scrollIntoView({ block: "nearest" });
					}
				}}
			>
				<span className="underline underline-offset-4">{status(target)}</span>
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
				const otherChildren = task.children.filter((id) => !task.dependencies.includes(id));
				return (
					<li key={task.id} className="min-w-0">
						<details id={prefix + task.id}>
							<summary className="cursor-pointer py-3 px-2 focus-visible:outline-2 focus-visible:outline-ring [overflow-wrap:anywhere]">
								<span className={task.waits[0]?.kind === "approval" ? "text-warning" : "font-medium"}>
									{status(task)}
								</span>
								<span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
									<span className="font-mono">{text("task", { id: task.id })}</span>
									<span>{text("chat", { id: task.channelId })}</span>
								</span>
							</summary>
							<div className="grid min-w-0 gap-3 px-2 pb-3 text-xs">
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
									<dt>{text("changed")}</dt>
									<dd>
										<time dateTime={new Date(task.updatedAt).toISOString()}>
											{clock.format(task.updatedAt)}
										</time>
									</dd>
								</dl>
								{task.waits.map((wait, index) => (
									<div
										key={`${wait.kind}-${wait.step ?? index}`}
										className="border-l-2 border-border pl-3 [overflow-wrap:anywhere]"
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
	const { text, locale } = useMessages(catalog);
	const query = useQuery({
		queryKey: ["pending-work"],
		queryFn: ({ signal }) => requestData(PendingWorkSchema, "/api/diagnostics/tasks", { signal }),
		gcTime: 0,
		retry: false,
		refetchInterval: 2000,
	});
	return (
		<section aria-label={text("title")} className="mt-4 grid min-w-0 gap-2 border-t border-border pt-4" lang={locale}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="font-medium">{text("title")}</h3>
				<Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
					{text(query.isError ? "retry" : "refresh")}
				</Button>
			</div>
			<p className="text-xs text-muted-foreground">{text("hint")}</p>
			{query.isError ? (
				<p role="alert">{text("error")}</p>
			) : !query.data ? (
				<p role="status">{text("loading")}</p>
			) : (
				<>
					{!query.data.tasks.length ? (
						<p role="status" className="text-xs text-muted-foreground">
							{text("empty")}
						</p>
					) : (
						<TaskList tasks={query.data.tasks} />
					)}
					{query.data.truncated && (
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
