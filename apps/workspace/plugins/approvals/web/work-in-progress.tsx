import { useMemo } from "react";
import { useActivity } from "./activity-messages";
import type { ActiveWork, Agent, ChannelSummary } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/class-names";
import { chatTitle } from "@/lib/display-format";
import { api } from "@/lib/workspace-api";
import { channelPath, type Navigate } from "@/lib/workspace-routes";

function familyOrder(rows: ActiveWork[]) {
	const children = new Map<string, ActiveWork[]>();
	for (const row of rows) {
		if (!row.parentChannelId) continue;
		const group = children.get(row.parentChannelId) ?? [];
		group.push(row);
		children.set(row.parentChannelId, group);
	}
	const levels = new Map<string, number>();
	const ordered: { row: ActiveWork; depth: number }[] = [];
	const pending = [...rows.filter((row) => !row.parentChannelId), ...rows].reverse();
	// Owners normally form a forest. Cyclic or orphaned records still get one visible row.
	while (pending.length) {
		const row = pending.pop();
		if (!row || levels.has(row.channelId)) continue;
		const depth = row.parentChannelId ? (levels.get(row.parentChannelId) ?? 0) + 1 : 0;
		levels.set(row.channelId, depth);
		ordered.push({ row, depth });
		const nested = children.get(row.channelId);
		if (nested) pending.push(...nested.reverse());
	}
	return ordered;
}

export function WorkInProgress({
	agent,
	agents,
	channels,
	navigate,
}: {
	agent: string;
	agents: Agent[];
	channels: ChannelSummary[];
	navigate: Navigate;
}) {
	const { text, locale } = useActivity();
	const wakeTime = useMemo(
		() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
		[locale],
	);
	function status(row: ActiveWork) {
		if (row.phase) return text(row.phase);
		if (row.state === "timer" && row.wakeAt !== undefined && !Number.isNaN(new Date(row.wakeAt).valueOf())) {
			return text("wakes", { time: wakeTime.format(row.wakeAt) });
		}
		if (row.state === "running" && row.runningTools) return text("runningTools", { count: row.runningTools });
		return text(row.state);
	}
	const active = useQuery({
		queryKey: ["active-work", agent],
		queryFn: () => api.activeWork(agent === "all" ? undefined : agent),
		refetchInterval: (query) => (query.state.data?.length ? 2500 : 15000),
		retry: 1,
	});
	if (active.isError)
		return (
			<p role="alert" className="text-sm text-muted-foreground">
				{text("failed")}{" "}
				<button type="button" className="underline" onClick={() => void active.refetch()}>
					{text("retry")}
				</button>
			</p>
		);
	if (!active.data?.length) return null;
	const titles = new Map(channels.map((chat) => [chat.id, chatTitle(chat, text("chat"))]));
	const owners = new Map(agents.map((a) => [a.id, a.name]));
	return (
		<section className="space-y-2">
			<h2 className="text-sm font-medium">{text("heading")}</h2>
			<ul aria-label={text("heading")} className="divide-y divide-border border-y border-border">
				{familyOrder(active.data).map(({ row, depth }) => (
					<li key={row.channelId}>
						<button
							type="button"
							onClick={() => navigate(channelPath(row.channelId))}
							className="block w-full min-w-0 rounded-lg py-2.5 px-2 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
						>
							<span
								className={cn(
									"grid min-w-0 gap-1 @md:grid-cols-[minmax(0,1fr)_auto] @md:items-center",
									depth > 0 && "border-s border-border ps-3",
									["", "ms-2", "ms-5", "ms-8"][Math.min(depth, 3)],
								)}
							>
								<span className="min-w-0">
									{row.parentChannelId && (
										<span className="sr-only">
											{text("child", { name: titles.get(row.parentChannelId) ?? text("chat") })}
										</span>
									)}
									<span className="block truncate text-sm font-medium">
										{titles.get(row.channelId) ?? text("chat")}
									</span>
									<span className="block break-words text-xs text-muted-foreground">
										{[
											...new Set([owners.get(row.profileId), owners.get(row.agentId)]),
											!row.runningTools && row.tasks > 1 && text("tasks", { count: row.tasks }),
											row.steering > 0 && text("steering", { count: row.steering }),
											row.followUps > 0 && text("followUps", { count: row.followUps }),
										]
											.filter(Boolean)
											.join(" · ")}
									</span>
								</span>
								<span
									className={
										row.state === "approval"
											? "text-xs text-warning font-medium"
											: "text-xs text-muted-foreground"
									}
								>
									{status(row)}
								</span>
							</span>
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}
