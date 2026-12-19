import type { Agent } from "@tome/shared";
import { Activity01Icon, Download01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Badge, Button, PageEmpty, PageShell } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { downloadAuditCsv } from "@/lib/downloads";
import { formatRelativeTime } from "@/lib/display-format";

export function ActivityPage({ agents }: { agents: Agent[] }) {
	const [agentFilter, setAgentFilter] = useState<string>("all");
	const [outcomeFilter, setOutcomeFilter] = useState("all");
	const [search, setSearch] = useState("");
	const [exporting, setExporting] = useState(false);
	const [exportError, setExportError] = useState<string | null>(null);

	const auditQuery = useQuery({
		queryKey: ["audit", agentFilter === "all" ? undefined : agentFilter],
		queryFn: () => api.listAudit(agentFilter === "all" ? undefined : agentFilter),
	});

	const filtering = agentFilter !== "all" || outcomeFilter !== "all" || search.trim() !== "";
	const rows = useMemo(() => {
		const list = auditQuery.data ?? [];
		const q = search.trim().toLowerCase();
		return list.filter((row) => {
			if (outcomeFilter !== "all" && row.outcome !== outcomeFilter) return false;
			if (!q) return true;
			return (
				row.action.toLowerCase().includes(q) ||
				row.subject.toLowerCase().includes(q) ||
				row.toolName?.toLowerCase().includes(q) ||
				(row.agentName ?? "").toLowerCase().includes(q) ||
				row.decision.toLowerCase().includes(q)
			);
		});
	}, [auditQuery.data, outcomeFilter, search]);

	const handleExport = async () => {
		setExporting(true);
		setExportError(null);
		try {
			await downloadAuditCsv();
		} catch (err) {
			setExportError(err instanceof Error ? err.message : String(err));
		} finally {
			setExporting(false);
		}
	};

	return (
		<PageShell
			className="@container"
			action={
				<Button disabled={exporting} onClick={() => void handleExport()} variant="outline">
					<HugeiconsIcon icon={Download01Icon} size={14} />
					<span>{exporting ? "Exporting…" : "Export CSV"}</span>
				</Button>
			}
			description="Filter the latest 200 events. CSV exports include up to 1,000 events across all workspaces, regardless of filters."
			title="Activity"
			width="wide"
		>
			{exportError && (
				<p role="alert" className="text-xs text-destructive">
					{exportError}
				</p>
			)}
			<div className="grid grid-cols-2 items-center gap-2.5 @xl:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_9rem]">
				<div className="col-span-2 @xl:col-span-1 flex min-w-0 items-center gap-2 rounded-lg border border-input bg-card px-3 h-9 focus-within:ring-2 focus-within:ring-ring">
					<HugeiconsIcon className="text-muted-foreground" icon={Search01Icon} size={14} />
					<input
						className="w-full min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
						onChange={(e) => setSearch(e.target.value)}
						aria-label="Filter activity"
						placeholder="Filter activity…"
						value={search}
					/>
				</div>
				<select
					aria-label="Filter by agent"
					className="h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2.5 py-0 text-xs leading-normal text-foreground focus-visible:ring-2 focus-visible:ring-ring"
					onChange={(e) => setAgentFilter(e.target.value)}
					value={agentFilter}
				>
					<option value="all">All profiles and projects</option>
					{agents.map((b) => (
						<option key={b.id} value={b.id}>
							{b.name}
						</option>
					))}
				</select>
				<select
					className="h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2.5 py-0 text-xs leading-normal text-foreground focus-visible:ring-2 focus-visible:ring-ring"
					aria-label="Filter by outcome"
					onChange={(e) => setOutcomeFilter(e.target.value)}
					value={outcomeFilter}
				>
					<option value="all">All outcomes</option>
					<option value="allowed">Allowed</option>
					<option value="refused">Refused</option>
					<option value="did-not-happen">Did not happen</option>
				</select>
			</div>

			{auditQuery.isPending ? (
				<p role="status" className="text-sm text-muted-foreground">
					Loading activity…
				</p>
			) : auditQuery.isError ? (
				<div role="alert" className="flex items-center gap-3 text-sm">
					Couldn’t load activity.
					<Button disabled={auditQuery.isFetching} onClick={() => void auditQuery.refetch()} variant="outline">
						Retry
					</Button>
				</div>
			) : rows.length === 0 ? (
				<div className="text-center">
					<PageEmpty
						description={
							filtering
								? "Try a different search, agent or outcome."
								: "Tool calls, approval decisions and connection changes will appear here."
						}
						icon={<HugeiconsIcon icon={Activity01Icon} size={28} />}
						title={filtering ? "No matching activity" : "No activity recorded"}
					/>
					{filtering && (
						<Button
							variant="outline"
							onClick={() => {
								setSearch("");
								setOutcomeFilter("all");
								setAgentFilter("all");
							}}
						>
							Clear filters
						</Button>
					)}
				</div>
			) : (
				<div className="overflow-x-auto rounded-xl border border-border bg-card">
					<table className="w-full min-w-3xl table-fixed text-left text-xs">
						<thead>
							<tr className="border-b border-border bg-secondary/40 text-muted-foreground">
								<th className="w-24 px-3 py-2.5 font-medium">Time</th>
								<th className="w-28 px-3 py-2.5 font-medium">Agent</th>
								<th className="w-32 px-3 py-2.5 font-medium">Action</th>
								<th className="px-3 py-2.5 font-medium">Subject</th>
								<th className="w-28 px-3 py-2.5 font-medium">Outcome</th>
								<th className="w-40 px-3 py-2.5 font-medium">Decision</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border">
							{rows.map((row) => (
								<tr className="hover:bg-secondary/25" key={row.id}>
									<td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">
										{formatRelativeTime(row.createdAt)}
									</td>
									<td className="truncate px-3 py-2.5 font-medium text-foreground">
										{row.agentName ?? "System"}
									</td>
									<td className="truncate px-3 py-2.5 text-foreground">{row.action}</td>
									<td
										className="truncate px-3 py-2.5 font-mono text-[11px] text-muted-foreground"
										title={row.subject}
									>
										{row.subject}
									</td>
									<td className="whitespace-nowrap px-3 py-2.5">
										<Badge
											variant={
												row.outcome === "allowed"
													? "success"
													: row.outcome === "refused"
														? "warning"
														: "destructive"
											}
										>
											{row.outcome}
										</Badge>
									</td>
									<td className="truncate px-3 py-2.5 text-muted-foreground" title={row.decision}>
										{row.decision}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</PageShell>
	);
}
