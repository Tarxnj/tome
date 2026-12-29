import { csvCell, type ReportSnapshot } from "@tome/shared";
import { downloadBlob } from "@/lib/downloads";
import { Button } from "@/components/ui/primitives";
import { useReportLabels } from "./messages";

export function ReportTable({ snapshot }: { snapshot: ReportSnapshot }) {
	const t = useReportLabels();
	const { columns, rows } = snapshot.table;
	const occurrences = new Map<string, number>();
	function rowKey(row: (typeof rows)[number]) {
		const label = JSON.stringify(row);
		const count = (occurrences.get(label) ?? 0) + 1;
		occurrences.set(label, count);
		return `${label}:${count}`;
	}
	function exportCsv() {
		const csv = [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
		downloadBlob(
			new Blob([csv], { type: "text/csv;charset=utf-8" }),
			`tome-report-${new Date(snapshot.at).toISOString().slice(0, 10)}.csv`,
		);
	}
	return (
		<section className="@container grid min-w-0 gap-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs text-muted-foreground" role="status">
					{t("sources", { count: snapshot.chats })}
				</span>
				<Button size="sm" variant="outline" onClick={exportCsv}>
					{t("download")}
				</Button>
			</div>
			<div className="max-h-[50dvh] min-w-0 overflow-auto rounded-xl border border-border">
				<table aria-label={t("table")} className="w-full text-start text-sm tabular-nums @max-lg:block">
					<thead className="sticky top-0 bg-secondary text-xs text-muted-foreground @max-lg:sr-only">
						<tr>
							{columns.map((label) => (
								<th key={label} className="px-4 py-3 text-nowrap font-medium" scope="col">
									{label}
								</th>
							))}
						</tr>
					</thead>
					<tbody className="divide-y divide-border @max-lg:block">
						{rows.map((row) => (
							<tr key={rowKey(row)} className="hover:bg-muted/40 @max-lg:grid @max-lg:gap-1.5 @max-lg:p-4">
								{row.map((value, col) => (
									<td
										key={columns[col]}
										className="max-w-80 px-4 py-3 align-top wrap-anywhere @max-lg:grid @max-lg:max-w-none @max-lg:grid-cols-[30%_minmax(0,1fr)] @max-lg:gap-2 @max-lg:p-0"
									>
										<span aria-hidden="true" className="hidden text-muted-foreground @max-lg:block">
											{columns[col]}
										</span>
										<span>{value === null ? "–" : String(value)}</span>
									</td>
								))}
							</tr>
						))}
						{!rows.length && (
							<tr>
								<td colSpan={columns.length} className="p-6 text-center text-muted-foreground">
									{t("nodata")}
								</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>
		</section>
	);
}
