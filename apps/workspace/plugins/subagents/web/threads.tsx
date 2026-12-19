import { WorktreeActions } from "../../git/web/worktree-review";
import { useState } from "react";
import type { SubagentRunSummary } from "@tome/shared";
import { AgentMark } from "../../agents/web/agent-mark";
import { Badge, Button, Input } from "@/components/ui/primitives";

const badges = {
	running: "in-progress",
	waiting_approval: "warning",
	failed: "destructive",
	cancelled: "secondary",
	completed: "success",
} as const;

type Threads = {
	runs: readonly SubagentRunSummary[];
	onOpen?: (id: string) => void;
};

function ThreadList({ runs, onOpen, label }: Threads & { label: "active" | "past" }) {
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
						<Badge variant={badges[run.status]}>{run.status.replace("_", " ")}</Badge>
					</div>
					<div className="text-xs text-muted-foreground">
						{run.kind === "delegation" ? `Delegated to ${run.targetAgentName}` : "Subagent"}
						{run.readOnly && " · read-only"}
						{run.branch && <code className="block break-all">{run.branch}</code>}
					</div>
					<p className="mt-1 line-clamp-2 text-sm break-words">{run.error || run.summary || run.task}</p>
					{onOpen && !run.checkoutRemoved && (
						<Button
							size="sm"
							variant="ghost"
							className="mt-1 -ml-2 text-primary"
							onClick={() => onOpen(run.childChannelId)}
						>
							Open thread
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
				[run.role, run.targetAgentName, run.task, run.status.replace("_", " "), run.summary, run.error].some(
					(text) => text?.toLowerCase().includes(query),
				),
			)
		: runs;
	const title = `Filter ${label} threads`;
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
					{matches.length} of {runs.length}
				</span>
			</div>
			<div className="max-h-[min(34dvh,22rem)] space-y-2 overflow-y-auto">
				{matches.length ? (
					matches.map(thread)
				) : (
					<p className="px-2 py-3 text-sm text-muted-foreground">No matching threads</p>
				)}
			</div>
		</div>
	);
}

export function SubagentThreads({ runs, onOpen }: Threads) {
	const [historyOpen, showHistory] = useState(false);
	if (!runs.length)
		return (
			<div className="px-4 py-8">
				<h2 className="mb-2 font-medium">Subagents</h2>
				<p className="text-sm text-muted-foreground">
					Ask in chat to delegate a separate task. Each subagent gets its own thread, and its progress and result
					appear here.
				</p>
				<blockquote className="mt-4 border-l-2 border-primary pl-3 text-sm">
					Ask a subagent to check the test failures while you read the code.
				</blockquote>
			</div>
		);
	const history = runs.filter((run) => run.status === "completed" || run.status === "cancelled");
	const active = runs.filter((run) => run.status !== "completed" && run.status !== "cancelled");
	const completed = history.filter((run) => run.status === "completed").length;
	const cancelled = history.length - completed;

	return (
		<section key={runs[0]?.parentChannelId} aria-label="Subagent threads" className="space-y-2">
			<div className="flex items-center justify-between pb-2 text-sm">
				<h2 className="font-semibold">Subagents</h2>
				<span className="text-xs text-muted-foreground">{runs.length} total</span>
			</div>
			<ThreadList runs={active} {...(onOpen !== undefined && { onOpen })} label="active" />
			{history.length > 0 && (
				<details className="text-sm" onToggle={(event) => showHistory(event.currentTarget.open)}>
					<summary className="cursor-pointer rounded-lg px-2 py-2 text-muted-foreground hover:bg-accent">
						{history.length} {history.length === 1 ? "thread" : "threads"} ·{" "}
						{[completed && `${completed} completed`, cancelled && `${cancelled} cancelled`]
							.filter(Boolean)
							.join(" · ")}
					</summary>
					<div className="mt-2 space-y-2 motion-safe:animate-in motion-safe:fade-in-0 duration-150">
						{historyOpen && <ThreadList runs={history} {...(onOpen !== undefined && { onOpen })} label="past" />}
					</div>
				</details>
			)}
		</section>
	);
}
