import { Button, Modal, PageShell, Badge } from "@/components/ui/primitives";
import { requestData, successResponse } from "@/lib/http-client";
import { useLanguage } from "@/lib/language";
import { ReportDetailSchema, ReportSummarySchema, type ReportDetail } from "@tome/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Type } from "typebox";
import { useEffect, useState } from "react";
import { ReportEditor, selection } from "./report-editor";
import { ReportTable } from "./report-table";
import { useReportLabels } from "./messages";

const listSchema = Type.Array(ReportSummarySchema);

function SavedReport({ report, edit, remove }: { report: ReportDetail; edit: () => void; remove: () => void }) {
	const labels = useReportLabels();
	const { locale } = useLanguage();
	const cache = useQueryClient();
	const [at, select] = useState(0);
	const [confirm, showConfirm] = useState(false);
	const id = report.id;
	const url = `/api/reports/${id}`;
	const queryKey = ["reports", report.definition.profileId];
	const run = useMutation({
		mutationFn: () =>
			requestData(ReportDetailSchema, `${url}/run`, {
				method: "POST",
				body: JSON.stringify({ revision: report.revision }),
			}),
		onSuccess(value) {
			select(0);
			cache.setQueryData([...queryKey, id], value);
		},
		onSettled: () => cache.invalidateQueries({ queryKey }),
	});
	const drop = useMutation({
		mutationFn: () => requestData(successResponse, `${url}?revision=${report.revision}`, { method: "DELETE" }),
		onSuccess: async () => {
			await cache.invalidateQueries({ queryKey, exact: true });
			cache.removeQueries({ queryKey: [...queryKey, id] });
			remove();
		},
	});
	const snapshot = report.history.find((row) => row.at === at) ?? report.history[0];
	const filters = snapshot?.filters;
	const busy = run.isPending || drop.isPending;
	return (
		<div className="space-y-5">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<h2 className="min-w-0 text-lg font-medium tracking-tight wrap-anywhere">{report.name}</h2>
					<Badge>{labels(report.automatic ? "auto" : "manual")}</Badge>
				</div>
				<div className="flex flex-wrap gap-2">
					<Button size="sm" variant="outline" disabled={busy} onClick={edit}>
						{labels("edit")}
					</Button>
					<Button size="sm" disabled={busy} onClick={() => run.mutate()}>
						{labels(run.isPending ? "working" : "rerun")}
					</Button>
				</div>
			</div>
			{(run.error || report.error) && (
				<p className="text-sm text-destructive" role="alert">
					{labels("failure")} {report.error ?? run.error?.message}
				</p>
			)}
			{snapshot && (
				<>
					<select
						aria-label={labels("history")}
						className={selection}
						value={snapshot.at}
						onChange={(e) => select(Number(e.target.value))}
					>
						{report.history.map((row, index) => (
							<option key={row.at} value={row.at}>
								{!index && `${labels("latest")} · `}
								{new Date(row.at).toLocaleString(locale)}
							</option>
						))}
					</select>
					<div className="flex flex-wrap items-center gap-2">
						{snapshot.revision && snapshot.revision !== report.revision && (
							<Badge>{labels("revision", { number: String(snapshot.revision) })}</Badge>
						)}
						<p className="text-sm text-muted-foreground wrap-anywhere">
							{!filters
								? labels("missingFilters")
								: filters.days
									? labels("days", { days: String(filters.days) })
									: labels("all")}
							{filters?.contains && ` · “${filters.contains}”`}
						</p>
					</div>
					<ReportTable snapshot={snapshot} />
				</>
			)}
			<Button
				disabled={busy}
				size="sm"
				variant="ghost"
				className="text-muted-foreground hover:text-destructive"
				onClick={() => showConfirm(true)}
			>
				{labels("remove")}
			</Button>
			<Modal open={confirm} title={labels("confirm")} description={labels("consequence")} onOpenChange={showConfirm}>
				{drop.error && (
					<p className="text-sm text-destructive" role="alert">
						{drop.error.message}
					</p>
				)}
				<div className="flex justify-end gap-2">
					<Button variant="ghost" onClick={() => showConfirm(false)}>
						{labels("cancel")}
					</Button>
					<Button variant="destructive" disabled={busy} onClick={() => drop.mutate()}>
						{labels("delete")}
					</Button>
				</div>
			</Modal>
		</div>
	);
}

export default function ReportsPage({ profileId }: { profileId: string }) {
	const t = useReportLabels();
	const [chosen, choose] = useState("");
	const [editor, setEditor] = useState<"new" | ReportDetail>();
	const list = useQuery({
		queryKey: ["reports", profileId],
		queryFn: ({ signal }) =>
			requestData(listSchema, `/api/reports?profile=${encodeURIComponent(profileId)}`, { signal }),
		refetchInterval: 5000,
	});
	const report = list.data?.find((item) => item.id === chosen) ?? list.data?.[0];
	const id = report?.id;
	useEffect(() => {
		if (id && chosen !== id) choose(id);
	}, [id, chosen]);
	const detail = useQuery({
		queryKey: ["reports", profileId, id],
		queryFn: ({ signal }) => requestData(ReportDetailSchema, `/api/reports/${id}`, { signal }),
		enabled: !!id,
		refetchInterval: (q) =>
			q.state.data?.updated === report?.updated && q.state.data?.error === report?.error ? false : 1000,
	});
	const error = list.error ?? detail.error;
	return (
		<PageShell
			title={t("title")}
			description={t("description")}
			width="wide"
			action={<Button onClick={() => setEditor("new")}>{t("new")}</Button>}
		>
			{error ? (
				<p role="alert" className="text-sm text-destructive">
					{error.message}
				</p>
			) : list.isPending || (id && detail.isPending) ? (
				<p role="status" className="text-sm text-muted-foreground">
					{t("loading")}
				</p>
			) : !id ? (
				<div className="max-w-lg border-t border-border py-6">
					<h2 className="font-medium">{t("empty")}</h2>
					<p className="mt-1 text-sm text-muted-foreground">{t("emptyHint")}</p>
				</div>
			) : (
				<>
					{list.data && list.data.length > 1 && (
						<select
							className={selection}
							aria-label={t("choose")}
							value={id}
							onChange={(e) => choose(e.target.value)}
						>
							{list.data.map((option) => (
								<option key={option.id} value={option.id}>
									{option.name}
								</option>
							))}
						</select>
					)}
					{detail.data && (
						<SavedReport
							key={`${id}:${detail.data.revision}`}
							report={detail.data}
							edit={() => setEditor(detail.data)}
							remove={() => choose("")}
						/>
					)}
				</>
			)}
			{editor && (
				<ReportEditor
					profileId={profileId}
					{...(editor !== "new" && { current: editor })}
					close={() => setEditor(undefined)}
					saved={(value) => {
						choose(value.id);
						setEditor(undefined);
					}}
				/>
			)}
		</PageShell>
	);
}
