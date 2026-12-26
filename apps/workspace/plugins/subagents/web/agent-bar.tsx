import { useLabels } from "@/lib/language";
import type { MessageQueues } from "../../chat/web/message-queue";
import type { SubagentRunSummary as Run } from "@tome/shared";
import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";

const labels = { waiting_approval: "Needs you", failed: "Failed", running: "Working" } as const;
type ActiveRun = Run & { status: keyof typeof labels };
function isActive(run: Run): run is ActiveRun {
	return run.status in labels;
}
export function AgentBar({
	queues,
	runs,
	expanded,
	toggle,
	open,
}: {
	runs: Run[];
	queues: MessageQueues;
	expanded: boolean;
	toggle: () => void;
	open: (id: string) => void;
}) {
	const t = useLabels();

	const [seen, setSeen] = useState<Set<string>>(() => new Set());
	const groups: Record<ActiveRun["status"], ActiveRun[]> = { waiting_approval: [], failed: [], running: [] };
	for (const run of runs) {
		if (isActive(run) && (run.status !== "failed" || !seen.has(run.id))) groups[run.status].push(run);
	}
	const { waiting_approval, failed, running } = groups;
	const active = [...waiting_approval, ...failed, ...running];
	function show() {
		if (!expanded && failed.length) setSeen(new Set([...seen, ...failed.map((r) => r.id)]));
		toggle();
	}
	return (
		<fieldset className="flex min-w-0 items-center gap-1" aria-label={t("Agent activity")}>
			<button
				type="button"
				title={t("All subagent threads")}
				aria-expanded={expanded}
				className="inline-flex shrink-0 items-center gap-1.5 min-h-10 @md/chat:min-h-8 rounded-lg px-2 py-1.5 transition-colors motion-reduce:transition-none text-muted-foreground hover:bg-secondary aria-expanded:bg-secondary aria-expanded:text-foreground"
				onClick={show}
			>
				<HugeiconsIcon icon={UserGroupIcon} size={15} /> {t("Subagents")}
				{runs.length > 0 && <span className="tabular-nums">{active.length || runs.length}</span>}
			</button>
			{active.slice(0, 2).map((r, i) => {
				const count = queues.get(r.childChannelId)?.length;
				const pending = count ? t("{count} pending", { count }) : "";
				const label = [pending, t(labels[r.status])].filter(Boolean).join(" · ");
				return (
					<button
						key={r.id}
						type="button"
						title={`${r.role} · ${label}`}
						className={
							"min-w-0 items-center gap-1.5 rounded-lg bg-secondary/75 px-2 py-1.5 hover:bg-accent " +
							(i ? "hidden @lg/chat:flex" : "flex")
						}
						onClick={() => open(r.childChannelId)}
					>
						<span
							className={
								"size-1.5 shrink-0 rounded-full " +
								(r.status === "running"
									? "bg-primary motion-safe:animate-pulse"
									: r.status === "failed"
										? "bg-destructive"
										: "bg-warning")
							}
						/>
						<span className="max-w-32 truncate">{r.role}</span>
						{pending && <span className="shrink-0 tabular-nums text-muted-foreground">{pending}</span>}
						<span
							className={r.status === "running" ? "sr-only" : "sr-only @xl/chat:not-sr-only @xl/chat:shrink-0"}
						>
							{t(labels[r.status])}
						</span>
					</button>
				);
			})}
			{active.length > 1 && (
				<button
					type="button"
					onClick={show}
					className={
						"shrink-0 rounded-md px-1.5 py-1 text-primary hover:bg-secondary " +
						(active.length === 2 ? "@lg/chat:hidden" : "")
					}
				>
					<span className="sr-only">{t("All active agents,")} </span>
					<span className="@lg/chat:hidden">+{active.length - 1}</span>
					{active.length > 2 && <span className="hidden @lg/chat:inline">+{active.length - 2}</span>}
				</button>
			)}
		</fieldset>
	);
}
