import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLabels } from "@/lib/language";
import { MessageQueue, type MessageQueues } from "../../chat/web/message-queue";
import { WorktreeActions } from "../../git/web/worktree-review";
import { useState } from "react";
import type { SubagentRunSummary } from "@tome/shared";
import { AgentMark } from "../../agents/web/agent-mark";
import { Badge, Button, Input } from "@/components/ui/primitives";
import { useWorkspaceInfo } from "@/extensions/workspace-context";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";

const status = {
	running: "running",
	waiting_approval: "waiting approval",
	failed: "failed",
	cancelled: "cancelled",
	completed: "completed",
} as const;
const badges = {
	running: "in-progress",
	waiting_approval: "warning",
	failed: "destructive",
	cancelled: "secondary",
	completed: "success",
} as const;

type Threads = {
	queues: MessageQueues;
	runs: readonly SubagentRunSummary[];
	onOpen?: (id: string) => void;
};

function inHistory(run: SubagentRunSummary) {
	return run.status === "completed" || run.status === "cancelled";
}

export function SubagentsButton({
	runs,
	queues,
	expanded,
	toggle,
}: Pick<Threads, "runs" | "queues"> & { expanded: boolean; toggle: () => void }) {
	const t = useLabels();
	const active = runs.filter((run) => !inHistory(run));
	const count = active.length || runs.length;
	const pending = active.reduce((sum, run) => sum + (queues.get(run.childChannelId)?.length ?? 0), 0);
	const waiting = active.some((run) => run.status === "waiting_approval");
	const failed = active.some((run) => run.status === "failed");
	const alert = waiting ? t("Needs you") : failed ? t("Failed") : "";
	const queued = pending ? t("{count} pending", { count: pending }) : "";
	return (
		<button
			type="button"
			aria-label={`${t("Subagents")} ${count}`}
			aria-description={[alert || (active.length ? t("Working") : ""), queued].filter(Boolean).join(" · ")}
			title={t("All subagent threads")}
			aria-expanded={expanded}
			className="inline-flex min-h-7 items-center gap-1.5 rounded-lg px-2 text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-secondary pointer-coarse:min-h-10"
			onClick={toggle}
		>
			<HugeiconsIcon icon={UserGroupIcon} size={15} />
			{t("Subagents")}
			<span className="tabular-nums">{count}</span>
			{alert ? (
				<span className={waiting ? "text-warning" : "text-destructive"}>{alert}</span>
			) : active.length ? (
				<span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
			) : null}
			{queued && <span className="tabular-nums">{queued}</span>}
		</button>
	);
}

function ThreadList({ runs, queues, onOpen, label }: Threads & { label: "active" | "past" }) {
	const t = useLabels();

	const [filter, setFilter] = useState("");
	function thread(run: SubagentRunSummary) {
		return (
			<div key={run.id} className="flex items-start gap-3 rounded-xl border border-border bg-card p-3">
				<AgentMark
					name={run.targetAgentName}
					seed={run.targetAgentAvatarSeed}
					size={28}
					startedBy="subagent"
					state={run.status === "running" ? "working" : run.status === "waiting_approval" ? "waiting" : "idle"}
				/>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-2">
						<span className="truncate text-sm font-semibold">{run.role}</span>
						<Badge variant={badges[run.status]}>{t(status[run.status])}</Badge>
					</div>
					<div className="text-xs text-muted-foreground">
						{run.kind === "delegation"
							? t("Delegated to {agent}", { agent: run.targetAgentName })
							: t("Subagent")}
						{run.readOnly && ` · ${t("read-only")}`}
						{run.branch && <code className="block break-all">{run.branch}</code>}
					</div>
					<p className="mt-1 line-clamp-2 text-sm break-words">{run.error || run.summary || run.task}</p>
					<MessageQueue messages={queues.get(run.childChannelId)} role={run.role} />
					{onOpen && !run.checkoutRemoved && (
						<Button
							size="sm"
							variant="ghost"
							className="mt-1 -ml-2 text-primary"
							onClick={() => onOpen(run.childChannelId)}
						>
							{t("Open thread")}
						</Button>
					)}
					{onOpen && run.branch && <WorktreeActions run={run} onOpen={onOpen} />}
				</div>
			</div>
		);
	}

	if (runs.length <= 4) return runs.map(thread);
	const query = filter.trim().toLowerCase();
	const matches = query
		? runs.filter((run) =>
				[run.role, run.targetAgentName, run.task, t(status[run.status]), run.summary, run.error].some((text) =>
					text?.toLowerCase().includes(query),
				),
			)
		: runs;
	const title = t(label === "active" ? "Filter active threads" : "Filter past threads");
	return (
		<div className="space-y-2">
			<div className="flex items-center gap-3">
				<Input
					type="search"
					value={filter}
					onChange={(e) => setFilter(e.target.value)}
					aria-label={title}
					placeholder={title}
					className="min-w-0 flex-1 text-base sm:text-sm"
				/>
				<span role="status" className="shrink-0 text-xs tabular-nums text-muted-foreground">
					{t("{count} of {total}", { count: matches.length, total: runs.length })}
				</span>
			</div>
			<div className="max-h-[min(34dvh,22rem)] space-y-2 overflow-y-auto">
				{matches.length ? (
					matches.map(thread)
				) : (
					<p className="px-2 py-3 text-sm text-muted-foreground">{t("No matching threads")}</p>
				)}
			</div>
		</div>
	);
}

export function SubagentThreads({ runs, queues, onOpen }: Threads) {
	const t = useLabels();
	const { channelId } = useWorkspaceInfo();

	const [historyOpen, showHistory] = useState(false);
	const additions = (
		<div className="flex min-w-0 flex-wrap items-center gap-2 text-xs empty:hidden">
			<WorkspaceOutlet slot="Subagents" value={{ channelId, runs, ...(onOpen && { openThread: onOpen }) }} />
		</div>
	);
	if (!runs.length)
		return (
			<div className="px-4 py-8">
				<h2 className="mb-2 font-medium">{t("Subagents")}</h2>
				<p className="text-sm text-muted-foreground">
					{t(
						"Ask in chat to delegate a separate task. Each subagent gets its own thread, and its progress and result appear here.",
					)}
				</p>
				<blockquote className="mt-4 border-s-2 border-primary ps-3 text-sm">
					{t("Ask a subagent to check the test failures while you read the code.")}
				</blockquote>
				{additions}
			</div>
		);
	const history = runs.filter(inHistory);
	const active = runs.filter((run) => !inHistory(run));
	const completed = history.filter((run) => run.status === "completed").length;
	const cancelled = history.length - completed;

	return (
		<section key={runs[0]?.parentChannelId} aria-label={t("Subagent threads")} className="space-y-2">
			<div className="flex items-center justify-between pb-2 text-sm">
				<h2 className="font-semibold">{t("Subagents")}</h2>
				<span className="text-xs text-muted-foreground">
					{runs.length} {t("total")}
				</span>
			</div>
			{additions}
			<ThreadList queues={queues} runs={active} {...(onOpen !== undefined && { onOpen })} label="active" />
			{history.length > 0 && (
				<details className="text-sm" onToggle={(event) => showHistory(event.currentTarget.open)}>
					<summary className="cursor-pointer rounded-lg px-2 py-2 text-muted-foreground hover:bg-accent">
						{history.length} {t(history.length === 1 ? "thread" : "threads")} ·{" "}
						{[
							completed && t("{count} completed", { count: completed }),
							cancelled && t("{count} cancelled", { count: cancelled }),
						]
							.filter(Boolean)
							.join(" · ")}
					</summary>
					<div className="mt-2 space-y-2 motion-safe:animate-in motion-safe:fade-in-0 duration-150">
						{historyOpen && (
							<ThreadList
								queues={queues}
								runs={history}
								{...(onOpen !== undefined && { onOpen })}
								label="past"
							/>
						)}
					</div>
				</details>
			)}
		</section>
	);
}
