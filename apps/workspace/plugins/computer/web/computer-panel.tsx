import { useLanguage, useLabels } from "@/lib/language";
import { WorkspaceFilesPane } from "../../workspace/web/workspace-files";
import { LiveScreenPane } from "./live-browser";
import type { Agent } from "@tome/shared";
import { Activity01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { lazy, useState } from "react";
import { api } from "@/lib/workspace-api";
import { updateComputerStatus } from "@/lib/server-events";

import { formatClockTime } from "@/lib/display-format";
import { Badge, Button } from "@/components/ui/primitives";

import type { ComputerTab } from "../../workspace/web/panel-layout";

const LiveTerminalPane = lazy(async () => ({
	default: (await import("../../execution/web/live-terminal")).LiveTerminalPane,
}));

function ActivityLogPane({ agentId }: { agentId: string }) {
	const { t, locale } = useLanguage();

	const activityQuery = useQuery({
		queryKey: ["computer-activity", agentId],
		queryFn: () => api.getComputerActivity(agentId),
	});

	if (activityQuery.isPending)
		return (
			<p role="status" className="p-4 text-sm text-muted-foreground">
				{t("Loading activity…")}
			</p>
		);
	if (activityQuery.isError)
		return (
			<div className="flex items-center justify-between gap-3 p-4 text-sm">
				<p role="alert">{t("Could not load activity.")}</p>
				<Button variant="outline" onClick={() => void activityQuery.refetch()} disabled={activityQuery.isFetching}>
					{t("Retry")}
				</Button>
			</div>
		);
	const entries = activityQuery.data;
	if (entries.length === 0) {
		return (
			<div className="flex h-full flex-col items-center justify-center p-6 text-center">
				<HugeiconsIcon className="mb-2 text-muted-foreground" icon={Activity01Icon} size={20} />
				<p className="text-sm font-medium text-foreground">{t("No computer activity yet")}</p>
				<p className="mt-1 text-xs text-muted-foreground">
					{t("Commands, file edits, and browser steps run by this agent will stream here live.")}
				</p>
			</div>
		);
	}
	return (
		<div className="h-full overflow-y-auto p-3 space-y-2.5">
			{[...entries].reverse().map((entry) => (
				<div className="rounded-lg border border-border bg-card p-3 space-y-1.5" key={entry.id}>
					<div className="flex items-center justify-between gap-2">
						<div className="min-w-0 flex items-center gap-2">
							<span className="text-xs font-medium text-foreground">{entry.step}</span>
							<span className="truncate font-mono text-[11px] text-muted-foreground">{entry.subject}</span>
						</div>
						<div className="flex shrink-0 items-center gap-1.5">
							{entry.refused ? (
								<Badge variant="warning">{t("Refused")}</Badge>
							) : entry.failed ? (
								<Badge variant="destructive">{t("Failed")}</Badge>
							) : entry.exitCode !== undefined ? (
								<Badge variant={entry.exitCode === 0 ? "success" : "destructive"}>
									{t("exit")} {entry.exitCode}
								</Badge>
							) : null}
							<span className="text-[10px] text-muted-foreground">
								{formatClockTime(new Date(entry.at).toISOString(), locale)}
							</span>
						</div>
					</div>
					{entry.output && (
						<pre className="max-h-36 overflow-auto rounded-md bg-secondary/60 p-2 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap break-all">
							{entry.output}
						</pre>
					)}
				</div>
			))}
		</div>
	);
}

export function ComputerPanel({ agent, tab, channelId }: { channelId: string; agent: Agent; tab: ComputerTab }) {
	const t = useLabels();

	const queryClient = useQueryClient();

	const statusQuery = useQuery({
		queryKey: ["computer-status", agent.id],
		queryFn: () => api.getComputerStatus(agent.id),
	});

	const status = statusQuery.data;
	const isHuman = status?.holder === "human";

	const [switching, setSwitching] = useState(false);
	const [controlError, setControlError] = useState("");
	const toggleControl = async (holder: "agent" | "human") => {
		if (switching) return false;
		setSwitching(true);
		try {
			setControlError("");
			const updated = await api.setComputerControl(agent.id, holder);
			updateComputerStatus(queryClient, updated);
			return updated.holder === holder;
		} catch {
			setControlError(t("Could not switch control. Check your connection and try again."));
			return false;
		} finally {
			setSwitching(false);
		}
	};

	return (
		<div className="flex h-full flex-col">
			{(tab !== "files" || agent.projectMachine || isHuman) && (
				<div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
					<div className="min-w-0">
						<div className="truncate text-sm font-medium text-foreground">
							{t("{name}'s computer", { name: agent.name })}
						</div>
						<div className="truncate font-mono text-[11px] text-muted-foreground">
							{tab === "screen"
								? t("Host browser")
								: agent.projectMachine
									? t("Remote · {machine}", { machine: agent.projectMachine })
									: agent.workspaceDir}
						</div>
					</div>
					<div className="flex shrink-0 items-center gap-1.5">
						{(tab === "screen" || isHuman) && (
							<Button
								disabled={switching || (!isHuman && !status?.browserRunning)}
								onClick={() => void toggleControl(isHuman ? "agent" : "human")}
								size="sm"
								variant={isHuman ? "default" : "outline"}
							>
								{isHuman ? t("Return control") : t("Take control")}
							</Button>
						)}
					</div>
				</div>
			)}

			{controlError && (
				<div role="alert" className="px-3 py-2 text-xs text-destructive">
					{controlError}
				</div>
			)}
			<div className="min-h-0 flex-1 overflow-hidden">
				{tab === "screen" && <LiveScreenPane agentId={agent.id} onTakeControl={toggleControl} status={status} />}
				{tab === "terminal" && (
					<LiveTerminalPane
						key={channelId}
						channelId={channelId}
						agentId={agent.id}
						remote={!!agent.projectMachine}
					/>
				)}
				{tab === "files" && <WorkspaceFilesPane channelId={channelId} agentId={agent.id} />}
				{tab === "activity" && <ActivityLogPane agentId={agent.id} />}
			</div>
		</div>
	);
}
