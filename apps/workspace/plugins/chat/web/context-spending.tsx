import { useLanguage } from "@/lib/language";
import { UsageReportSchema, type UsageReport } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { requestData } from "@/lib/http-client";
import { formatCost } from "@/lib/display-format";

const groups = [
	["day", "Day"],
	["month", "Month"],
	["project", "Project or agent"],
	["model", "Model"],
	["machine", "Machine"],
	["scope", "Chat and helpers"],
] as const;

function Spending({ rows }: { rows: UsageReport["workspace"] }) {
	const { t, locale } = useLanguage();

	const [by, setBy] = useState<(typeof groups)[number][0]>("scope");
	const values = new Map<string, { cost: number; tokens: number; replies: number; unpriced: number }>();
	for (const row of rows) {
		if (by === "scope" && row.scope === "other") continue;
		const label =
			by === "month"
				? row.day.slice(0, 7)
				: by === "scope"
					? row.scope === "chat"
						? t("This chat")
						: t("Subagents")
					: row[by];
		const value = values.get(label) ?? { cost: 0, tokens: 0, replies: 0, unpriced: 0 };
		value.cost += row.cost;
		value.tokens += row.tokens;
		value.replies += row.replies;
		value.unpriced += row.unpriced;
		values.set(label, value);
	}
	const chart = [...values];
	if (by !== "day" && by !== "month") chart.sort((a, b) => b[1].cost - a[1].cost);
	const max = chart.reduce((v, [, r]) => Math.max(v, r.cost), 0);
	return (
		<section aria-label={t("Spending")} className="mt-4 space-y-2">
			<label className="flex items-center justify-between gap-2">
				<span className="font-medium">{t("Spending by")}</span>
				<select
					className="rounded-lg border border-border bg-background p-1 text-sm"
					value={by}
					onChange={(e) => {
						const option = groups.find(([key]) => key === e.currentTarget.value);
						if (option) setBy(option[0]);
					}}
				>
					{groups.map(([key, name]) => (
						<option key={key} value={key}>
							{t(name)}
						</option>
					))}
				</select>
			</label>
			<p className="text-xs text-muted-foreground">
				{by === "scope" ? t("This chat and its subagents") : t("All saved chats on this host")}{" "}
				{t("· Estimated USD · UTC")}
			</p>
			<ol className="max-h-52 space-y-2 overflow-auto">
				{chart.map(([key, row]) => (
					<li key={key} className="space-y-1">
						<div className="flex justify-between gap-3">
							<span className="break-all">{key}</span>
							<span className="shrink-0">
								{row.unpriced === row.replies ? t("Price unavailable") : formatCost(row.cost, locale)}
							</span>
						</div>
						{max > 0 && (
							<div className="h-1 rounded-full bg-muted">
								<div
									className="h-full rounded-full bg-primary"
									style={{ width: `${(100 * row.cost) / max}%` }}
								/>
							</div>
						)}
						<div className="text-xs text-muted-foreground">
							{row.tokens.toLocaleString(locale)} {t("tokens")}
							{row.unpriced > 0 && row.unpriced < row.replies && ` ${t("· Some prices unavailable")}`}
						</div>
					</li>
				))}
			</ol>
		</section>
	);
}

export default function ContextSpending({ channelId }: { channelId: string }) {
	const { t, locale } = useLanguage();

	const query = useQuery({
		queryKey: ["usage", channelId],
		queryFn: ({ signal }) =>
			requestData(UsageReportSchema, `/api/channels/${encodeURIComponent(channelId)}/usage`, { signal }),
		staleTime: 0,
	});
	if (!query.data) return <p role="status">{query.isError ? t("Usage unavailable.") : t("Loading usage…")}</p>;
	const { context, workspace } = query.data;
	return (
		<div className="mt-3 border-y border-border py-3">
			<div className="font-medium">{t("Current context")}</div>
			{context.window ? (
				<>
					<div>
						{t("{used} of {total} tokens · {remaining} remaining", {
							used: context.used,
							total: context.window,
							remaining: Math.max(0, context.window - context.used),
						})}
					</div>
					<meter
						className="my-2 block h-1.5 w-full overflow-hidden rounded-full bg-muted [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-muted [&::-webkit-meter-optimum-value]:bg-primary [&::-moz-meter-bar]:bg-primary"
						min={0}
						max={context.window}
						value={context.used}
						aria-label={t("Context used")}
					/>
					{context.blocking !== null && (
						<p className="text-xs text-muted-foreground">
							{t("Compaction thresholds for older messages")}
							{context.background !== null &&
								` ${t("· Background above {count}", { count: context.background })}`}{" "}
							{t("· Before sending above {count}", { count: context.blocking })}
						</p>
					)}
				</>
			) : (
				<p>{t("{count} tokens · Model limit unavailable", { count: context.used })}</p>
			)}
			<dl className="mt-3 grid grid-cols-[1fr_auto] gap-1 text-xs">
				{context.parts.map((p) => (
					<div key={p.label} className="contents">
						<dt className="break-all">{p.label}</dt>
						<dd>≈ {p.tokens.toLocaleString(locale)}</dd>
					</div>
				))}
			</dl>
			<p className="mt-2 text-xs text-muted-foreground">
				{t("Each share is estimated from the size of the content. Providers report totals only.")}
			</p>
			<Spending rows={workspace} />
		</div>
	);
}
