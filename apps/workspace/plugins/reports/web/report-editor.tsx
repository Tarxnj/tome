import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Modal, Switch, Textarea } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { ReportSnapshotSchema, ReportDetailSchema, type ReportDefinition, type ReportDetail } from "@tome/shared";
import { ReportTable } from "./report-table";
import { useReportLabels } from "./messages";

export const selection = "h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2 text-sm";

function templates(t: ReturnType<typeof useReportLabels>) {
	const columns = (...labels: string[]) => JSON.stringify(labels);
	const personal = JSON.stringify(t("personal"));
	return [
		{
			title: t("overview"),
			body: `return {
  columns: ${columns(t("chat"), t("project"), t("state"), t("active"))},
  rows: chats.map(c => [
    c.title, c.project || ${personal}, c.state, c.active.slice(0, 10)
  ])
};`,
		},
		{
			title: t("usage"),
			body: `const groups = new Map();
const names = new Map();
for (const c of chats) {
  const key = c.projectId;
  if (!groups.has(key)) names.set(c.project, (names.get(c.project) ?? 0) + 1);
  const total = groups.get(key) ?? [c.project, 0, 0, 0, 0];
  total[1] += c.calls;
  total[2] += c.tokens;
  total[3] += c.cost;
  total[4] += c.unpriced;
  groups.set(key, total);
}
let personal = ${personal};
for (let i = 1; names.has(personal); i++) {
  personal = ${JSON.stringify(t("noProject"))} + (i > 1 ? " " + i : "");
}
return {
  columns: ${columns(t("project"), t("calls"), t("tokens"), t("price"), t("unpriced"))},
  rows: [...groups].map(([id, [name, calls, tokens, cost, missing]]) => {
    const label = names.get(name) > 1 ? name + " (" + id + ")" : name || personal;
    return [label, calls, tokens, cost.toFixed(4), missing];
  })
};`,
		},
		{
			title: t("follow"),
			body: `return {
  columns: ${columns(t("chat"), t("state"), t("active"))},
  rows: chats.filter(c => c.unread || c.state === "waiting")
    .map(c => [c.title, c.state, c.active.slice(0, 10)])
};`,
		},
	] as const;
}
const periods = [7, 30, 90, 0] as const;

function revealResult(node: HTMLElement | null) {
	node?.scrollIntoView({ block: "start", behavior: "instant" });
}

export function ReportEditor({
	profileId,
	current,
	proposal,
	close,
	saved,
}: {
	profileId: string;
	current?: ReportDetail;
	proposal?: string;
	close: () => void;
	saved: (detail: ReportDetail) => void;
}) {
	const t = useReportLabels();
	const cache = useQueryClient();
	const options = templates(t);
	const [draft, update] = useState<ReportDefinition>(
		current?.definition ?? {
			name: proposal ? t("newBlank") : options[0].title,
			profileId,
			days: 30,
			contains: "",
			automatic: false,
			code: proposal ?? options[0].body,
		},
	);
	const preview = useMutation({
		mutationFn: () =>
			requestData(ReportSnapshotSchema, "/api/reports/preview", { method: "POST", body: JSON.stringify(draft) }),
	});
	const save = useMutation({
		mutationFn: () =>
			requestData(ReportDetailSchema, current ? `/api/reports/${current.id}` : "/api/reports", {
				method: current ? "PUT" : "POST",
				body: JSON.stringify(current ? { definition: draft, revision: current.revision } : draft),
			}),
		async onSuccess(detail) {
			cache.setQueryData(["reports", profileId, detail.id], detail);
			await cache.invalidateQueries({ queryKey: ["reports", profileId], exact: true });
			saved(detail);
		},
	});
	function patch(change: Partial<ReportDefinition>) {
		preview.reset();
		save.reset();
		update({ ...draft, ...change });
	}
	const error = preview.error ?? save.error;
	const pending = preview.isPending || save.isPending;
	const invalid = pending || !draft.name.trim() || !draft.code.trim();
	return (
		<Modal
			open
			title={current ? t("edit") : proposal ? t("review") : t("new")}
			maxWidth="max-w-2xl"
			onOpenChange={(open) => {
				if (!open && !save.isPending) close();
			}}
			description={proposal ? t("read") : t("created")}
		>
			<fieldset disabled={pending} className="grid min-w-0 grid-cols-1 gap-4 text-sm sm:grid-cols-2">
				<label htmlFor="reports-name" className="grid gap-1.5">
					{t("name")}
					<Input
						id="reports-name"
						maxLength={100}
						value={draft.name}
						onChange={(e) => patch({ name: e.target.value })}
					/>
				</label>
				<label className="grid gap-1.5">
					{t("template")}
					<select
						className={selection}
						value={options.findIndex((entry) => entry.body === draft.code)}
						onChange={(e) => {
							const option = options[Number(e.target.value)];
							if (option)
								patch({
									code: option.body,
									...(options.some((o) => o.title === draft.name) && { name: option.title }),
								});
						}}
					>
						<option value={-1} disabled>
							{t("custom")}
						</option>
						{options.map((option, i) => (
							<option value={i} key={option.title}>
								{option.title}
							</option>
						))}
					</select>
				</label>
				<label className="grid gap-1.5">
					{t("window")}
					<select
						className={selection}
						value={draft.days}
						onChange={(e) => patch({ days: periods.find((d) => d === Number(e.target.value)) ?? 0 })}
					>
						{periods.map((days) => (
							<option key={days} value={days}>
								{days ? t("days", { days: String(days) }) : t("all")}
							</option>
						))}
					</select>
				</label>
				<label htmlFor="reports-filter" className="grid gap-1.5">
					{t("filter")}
					<Input
						id="reports-filter"
						maxLength={120}
						value={draft.contains}
						placeholder={t("optional")}
						onChange={(e) => patch({ contains: e.target.value })}
					/>
				</label>
				<div className="flex items-center justify-between gap-3 sm:col-span-2">
					<div>
						{t("automatic")}
						<p className="text-xs text-muted-foreground">{t("scope")}</p>
					</div>
					<Switch
						disabled={pending}
						ariaLabel={t("automatic")}
						checked={draft.automatic}
						onCheckedChange={(automatic) => patch({ automatic })}
					/>
				</div>
				<details open={!!proposal} className="sm:col-span-2">
					<summary className="cursor-pointer text-muted-foreground">{t("code")}</summary>
					<Textarea
						aria-label="JavaScript"
						spellCheck={false}
						rows={8}
						maxLength={16384}
						className="mt-3 font-mono text-xs leading-relaxed"
						value={draft.code}
						onChange={(e) => patch({ code: e.target.value })}
					/>
					<p className="mt-1 text-xs text-muted-foreground">{t("help")}</p>
				</details>
			</fieldset>
			{error && (
				<p ref={revealResult} role="alert" className="mt-3 scroll-mt-4 text-sm text-destructive">
					{error.message}
				</p>
			)}
			{preview.data && (
				<div ref={revealResult} className="mt-4 scroll-mt-4">
					<ReportTable snapshot={preview.data} />
				</div>
			)}
			<div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-popover px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 sm:py-4">
				<Button variant="ghost" disabled={save.isPending} onClick={close}>
					{t("cancel")}
				</Button>
				<Button variant="outline" disabled={invalid} onClick={() => preview.mutate()}>
					{preview.isPending ? t("working") : t("preview")}
				</Button>
				<Button disabled={invalid} onClick={() => save.mutate()}>
					{save.isPending ? t("working") : t("save")}
				</Button>
			</div>
		</Modal>
	);
}
