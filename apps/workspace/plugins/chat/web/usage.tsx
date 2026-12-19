import { UsageReportSchema } from "@tome/shared";
import type { ChannelDetail, UsageReport } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { requestData } from "@/lib/http-client";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const groups = {
	day: "Day",
	month: "Month",
	project: "Project or agent",
	model: "Model",
	machine: "Machine",
	scope: "Chat and helpers",
} as const;

function Spending({ rows }: { rows: UsageReport["workspace"] }) {
	const [by, setBy] = useState<keyof typeof groups>("scope");
	const values = new Map<string, { cost: number; tokens: number; replies: number; unpriced: number }>();
	for (const row of rows) {
		if (by === "scope" && row.scope === "other") continue;
		const label =
			by === "month"
				? row.day.slice(0, 7)
				: by === "scope"
					? row.scope === "chat"
						? "This chat"
						: "Subagents"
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
		<section aria-label="Spending" className="mt-4 space-y-2">
			<label className="flex items-center justify-between gap-2">
				<span className="font-medium">Spending by</span>
				<select
					className="rounded-lg border border-border bg-background p-1 text-sm"
					value={by}
					onChange={(e) => setBy(e.target.value as keyof typeof groups)}
				>
					{Object.entries(groups).map(([key, name]) => (
						<option key={key} value={key}>
							{name}
						</option>
					))}
				</select>
			</label>
			<p className="text-xs text-muted-foreground">
				{by === "scope" ? "This chat and its subagents" : "All saved chats on this host"} · Estimated USD · UTC
			</p>
			<ol className="max-h-52 space-y-2 overflow-auto">
				{chart.map(([key, row]) => (
					<li key={key} className="space-y-1">
						<div className="flex justify-between gap-3">
							<span className="break-all">{key}</span>
							<span className="shrink-0">
								{row.unpriced === row.replies ? "Price unavailable" : money.format(row.cost)}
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
							{row.tokens.toLocaleString()} tokens
							{row.unpriced > 0 && row.unpriced < row.replies && " · Some prices unavailable"}
						</div>
					</li>
				))}
			</ol>
		</section>
	);
}

function Breakdown({ channelId }: { channelId: string }) {
	const query = useQuery({
		queryKey: ["usage", channelId],
		queryFn: ({ signal }) =>
			requestData(UsageReportSchema, `/api/channels/${encodeURIComponent(channelId)}/usage`, { signal }),
		staleTime: 0,
	});
	if (!query.data) return <p role="status">{query.isError ? "Usage unavailable." : "Loading usage…"}</p>;
	const { context, workspace } = query.data;
	return (
		<div className="mt-3 border-y border-border py-3">
			<div className="font-medium">Current context</div>
			{context.window ? (
				<>
					<div>
						{context.used.toLocaleString()} of {context.window.toLocaleString()} tokens ·{" "}
						{Math.max(0, context.window - context.used).toLocaleString()} remaining
					</div>
					<meter
						className="my-2 block h-1.5 w-full overflow-hidden rounded-full bg-muted [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-muted [&::-webkit-meter-optimum-value]:bg-primary [&::-moz-meter-bar]:bg-primary"
						min={0}
						max={context.window}
						value={context.used}
						aria-label="Context used"
					/>
					{context.blocking !== null && (
						<p className="text-xs text-muted-foreground">
							Compaction thresholds for older messages
							{context.background !== null && ` · Background above ${context.background.toLocaleString()}`} ·
							Before sending above {context.blocking.toLocaleString()}
						</p>
					)}
				</>
			) : (
				<p>{context.used.toLocaleString()} tokens · Model limit unavailable</p>
			)}
			<dl className="mt-3 grid grid-cols-[1fr_auto] gap-1 text-xs">
				{context.parts.map((p) => (
					<div key={p.label} className="contents">
						<dt className="break-all">{p.label}</dt>
						<dd>≈ {p.tokens.toLocaleString()}</dd>
					</div>
				))}
			</dl>
			<p className="mt-2 text-xs text-muted-foreground">
				Each share is estimated from the size of the content. Providers report totals only.
			</p>
			<Spending rows={workspace} />
		</div>
	);
}

export function Usage({ usage, messages, channel }: ChannelDetail) {
	const [open, setOpen] = useState(false);
	if (!usage.totalTokens) return null;
	return (
		<section className="rounded-xl bg-secondary/60 p-4 text-sm tabular-nums" aria-label="Token usage">
			<dl className="grid grid-cols-3 gap-2">
				{[
					{ label: "Total tokens", count: usage.totalTokens },
					{ label: "Input", count: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens },
					{ label: "Output", count: usage.outputTokens },
					{ label: "Uncached", count: usage.inputTokens },
					{ label: "Cache read", count: usage.cacheReadTokens },
					{ label: "Cache write", count: usage.cacheWriteTokens },
				].map(({ label, count }) => (
					<div key={label}>
						<dt className="text-xs text-muted-foreground">{label}</dt>
						<dd className="mt-1 break-words font-medium">{count.toLocaleString()}</dd>
					</div>
				))}
			</dl>
			{usage.cost > 0 && <p className="mt-2 text-xs">Estimated cost ${usage.cost.toFixed(4)}</p>}
			<details onToggle={(e) => setOpen(e.currentTarget.open)} className="mt-3">
				<summary className="cursor-pointer font-medium">Context and spending</summary>
				{open && <Breakdown channelId={channel.id} />}
			</details>
			<details className="mt-3 border-t border-border pt-3 text-xs">
				<summary className="cursor-pointer font-medium">Usage by response</summary>
				<ol className="mt-2 max-h-44 overflow-auto">
					{messages
						.flatMap(({ id, usage }) => (usage?.totalTokens ? [{ id, ...usage }] : []))
						.map((item, index) => (
							<li className="py-2" key={item.id}>
								<div className="flex justify-between gap-3">
									<span>Response {index + 1}</span>
									<span>
										{item.totalTokens.toLocaleString()} tokens
										{item.cost > 0 && ` · $${item.cost.toFixed(4)}`}
									</span>
								</div>
								<p className="mt-1 text-muted-foreground">
									{item.input.toLocaleString()} uncached · {item.cacheRead.toLocaleString()} read ·{" "}
									{item.cacheWrite.toLocaleString()} written · {item.output.toLocaleString()} out
								</p>
							</li>
						))}
				</ol>
			</details>
		</section>
	);
}
