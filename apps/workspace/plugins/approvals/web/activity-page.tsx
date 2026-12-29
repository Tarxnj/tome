import { useLanguage } from "@/lib/language";
import { useActivity } from "./activity-messages";
import { WorkInProgress } from "./work-in-progress";
import type { Navigate } from "@/lib/workspace-routes";
import type { BootstrapData } from "@tome/shared";
import { Activity01Icon, Download01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Badge, Button, PageEmpty, PageShell } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { downloadAuditCsv } from "@/lib/downloads";
import { formatRelativeTime } from "@/lib/display-format";

export function ActivityPage({ data, navigate }: { data: BootstrapData; navigate: Navigate }) {
	const { text, locale } = useActivity();
	const language = useLanguage();
	const { agents, channels } = data;
	const [agentFilter, setAgentFilter] = useState<string>("all");
	const [outcomeFilter, setOutcomeFilter] = useState("all");
	const [search, setSearch] = useState("");
	const [exporting, setExporting] = useState(false);
	const [exportError, setExportError] = useState<string | null>(null);

	const settings = data.managedPolicy?.plugins?.approvals;
	const auditQuery = useQuery({
		queryKey: ["audit", agentFilter === "all" ? undefined : agentFilter, settings?.maxAuditRows?.value],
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
			lang={locale}
			className="@container"
			action={
				<Button
					disabled={exporting || settings?.allowAuditExport?.value === false}
					onClick={() => void handleExport()}
					variant="outline"
				>
					<HugeiconsIcon icon={Download01Icon} size={14} />
					<span>{text(exporting ? "exporting" : "export")}</span>
				</Button>
			}
			description={text("description")}
			title={text("title")}
			width="wide"
		>
			<WorkInProgress agent={agentFilter} navigate={navigate} agents={agents} channels={channels} />
			{exportError && (
				<p role="alert" className="text-xs text-destructive">
					{exportError}
				</p>
			)}
			<div className="space-y-2">
				<h2 className="text-sm font-medium">{text("history")}</h2>
				<div className="grid grid-cols-1 @sm:grid-cols-2 items-center gap-2.5 @xl:grid-cols-[minmax(0,1fr)_11rem_9rem]">
					<div className="@sm:col-span-2 @xl:col-span-1 flex min-w-0 items-center gap-2 rounded-lg border border-input bg-card px-3 h-9 focus-within:ring-2 focus-within:ring-ring">
						<HugeiconsIcon className="text-muted-foreground" icon={Search01Icon} size={14} />
						<input
							className="w-full min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
							onChange={(e) => setSearch(e.target.value)}
							aria-label={text("search")}
							placeholder={`${text("search")}…`}
							value={search}
						/>
					</div>
					<select
						aria-label={text("filterAgent")}
						className="h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2.5 py-0 text-xs leading-normal text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						onChange={(e) => setAgentFilter(e.target.value)}
						value={agentFilter}
					>
						<option value="all">{text("allSpaces")}</option>
						{agents.map((b) => (
							<option key={b.id} value={b.id}>
								{b.name}
							</option>
						))}
					</select>
					<select
						className="h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2.5 py-0 text-xs leading-normal text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						aria-label={text("filterResult")}
						onChange={(e) => setOutcomeFilter(e.target.value)}
						value={outcomeFilter}
					>
						<option value="all">{text("allResults")}</option>
						<option value="allowed">{text("allowed")}</option>
						<option value="refused">{text("refused")}</option>
						<option value="did-not-happen">{text("did-not-happen")}</option>
					</select>
				</div>
			</div>

			{auditQuery.isPending ? (
				<p role="status" className="text-sm text-muted-foreground">
					{text("loading")}
				</p>
			) : auditQuery.isError ? (
				<div role="alert" className="flex items-center gap-3 text-sm">
					{text("error")}
					<Button disabled={auditQuery.isFetching} onClick={() => void auditQuery.refetch()} variant="outline">
						{text("retry")}
					</Button>
				</div>
			) : rows.length === 0 ? (
				<div className="text-center">
					<PageEmpty
						description={text(filtering ? "tryAgain" : "emptyHint")}
						icon={<HugeiconsIcon icon={Activity01Icon} size={28} />}
						title={text(filtering ? "noMatches" : "empty")}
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
							{text("clear")}
						</Button>
					)}
				</div>
			) : (
				<div className="overflow-hidden rounded-xl border border-border bg-card">
					<table className="w-full table-fixed text-start text-xs">
						<thead className="@max-3xl:sr-only">
							<tr className="border-b border-border bg-secondary/40 text-muted-foreground">
								<th className="w-24 px-3 py-2.5 font-medium">{text("time")}</th>
								<th className="w-28 px-3 py-2.5 font-medium">{text("agent")}</th>
								<th className="w-32 px-3 py-2.5 font-medium">{text("action")}</th>
								<th className="px-3 py-2.5 font-medium">{text("subject")}</th>
								<th className="w-28 px-3 py-2.5 font-medium">{text("outcome")}</th>
								<th className="w-40 px-3 py-2.5 font-medium">{text("decision")}</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border">
							{rows.map((row) => (
								<tr
									className="hover:bg-secondary/25 @max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:gap-x-3 @max-3xl:gap-y-1 @max-3xl:p-3 @max-3xl:[&>td]:p-0"
									key={row.id}
								>
									<td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground @max-3xl:col-start-2 @max-3xl:row-start-1 @max-3xl:text-end">
										{formatRelativeTime(row.createdAt, language)}
									</td>
									<td className="truncate px-3 py-2.5 font-medium text-foreground @max-3xl:col-start-1 @max-3xl:row-start-1 @max-3xl:text-muted-foreground">
										{row.agentName ?? text("system")}
									</td>
									<td className="truncate px-3 py-2.5 text-foreground @max-3xl:col-start-1 @max-3xl:row-start-2 @max-3xl:text-sm @max-3xl:font-medium">
										{row.action}
									</td>
									<td
										className="truncate px-3 py-2.5 font-mono text-[11px] text-muted-foreground @max-3xl:col-span-full @max-3xl:whitespace-normal @max-3xl:[overflow-wrap:anywhere]"
										title={row.subject}
									>
										{row.subject}
									</td>
									<td className="whitespace-nowrap px-3 py-2.5 @max-3xl:col-start-2 @max-3xl:row-start-2 @max-3xl:text-end">
										<Badge
											variant={
												row.outcome === "allowed"
													? "success"
													: row.outcome === "refused"
														? "warning"
														: "destructive"
											}
										>
											{text(row.outcome)}
										</Badge>
									</td>
									<td
										className="truncate px-3 py-2.5 text-muted-foreground @max-3xl:col-span-full @max-3xl:whitespace-normal @max-3xl:[overflow-wrap:anywhere]"
										title={row.decision}
									>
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
