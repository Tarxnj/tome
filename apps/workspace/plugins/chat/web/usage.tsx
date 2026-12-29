import { useLanguage } from "@/lib/language";
import type { ChannelDetail } from "@tome/shared";
import { lazy, Suspense, useState } from "react";
import { formatCost, formatTokens, hasUsage } from "@/lib/display-format";

const ContextSpending = lazy(() => import("./context-spending"));

export function Usage({ usage, messages, channel, earlierThrough }: ChannelDetail) {
	const { t, locale } = useLanguage();

	const [open, setOpen] = useState(false);
	if (!hasUsage(usage)) return null;
	const latest = messages.findLast((item) => item.role === "assistant" && !item.isCompaction)?.usage;
	const input = latest ? latest.input + latest.cacheRead + latest.cacheWrite : 0;
	return (
		<section className="rounded-xl bg-secondary/60 p-4 text-sm tabular-nums" aria-label={t("Token usage")}>
			<dl className="grid grid-cols-3 gap-2">
				{[
					{ label: t("Total tokens"), count: usage.totalTokens },
					{ label: t("Input"), count: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens },
					{ label: t("Output"), count: usage.outputTokens },
					{ label: t("Uncached"), count: usage.inputTokens },
					{ label: t("Cache read"), count: usage.cacheReadTokens },
					{ label: t("Cache write"), count: usage.cacheWriteTokens },
				].map(({ label, count }) => (
					<div key={label}>
						<dt className="text-xs text-muted-foreground">{label}</dt>
						<dd className="mt-1 break-words font-medium">{count.toLocaleString(locale)}</dd>
					</div>
				))}
			</dl>
			{latest && input > 0 && (
				<p className="mt-2 text-xs text-muted-foreground">
					{t("Last request · {percent} of input read from cache", {
						percent: (latest.cacheRead / input).toLocaleString(locale, { style: "percent" }),
					})}
				</p>
			)}
			{usage.cost > 0 && (
				<p className="mt-2 text-xs">
					{t("Estimated cost")} {formatCost(usage.cost, locale)}
				</p>
			)}
			<details onToggle={(e) => setOpen(e.currentTarget.open)} className="mt-3">
				<summary className="cursor-pointer font-medium">{t("Context and spending")}</summary>
				{open && (
					<Suspense fallback={<p role="status">{t("Loading usage…")}</p>}>
						<ContextSpending channelId={channel.id} />
					</Suspense>
				)}
			</details>
			<details className="mt-3 border-t border-border pt-3 text-xs">
				<summary className="cursor-pointer font-medium">{t("Usage by response")}</summary>
				{earlierThrough !== undefined && (
					<p className="mt-2 text-muted-foreground">
						{t("Only loaded replies are listed. Show earlier messages in the chat to see more.")}
					</p>
				)}
				<ol className="mt-2 max-h-44 overflow-auto">
					{messages
						.flatMap(({ id, createdAt, usage }) =>
							usage && hasUsage(usage) ? [{ id, createdAt, ...usage }] : [],
						)
						.map((item, index) => (
							<li className="py-2" key={item.id}>
								<div className="flex justify-between gap-3">
									{earlierThrough === undefined ? (
										<span>{t("Response {number}", { number: index + 1 })}</span>
									) : (
										<time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale)}</time>
									)}
									<span>
										{formatTokens(item.totalTokens, t)}
										{item.cost > 0 && ` · ${formatCost(item.cost, locale)}`}
									</span>
								</div>
								<p className="mt-1 text-muted-foreground">
									{t("{input} uncached · {read} read · {written} written · {output} out", {
										input: item.input,
										read: item.cacheRead,
										written: item.cacheWrite,
										output: item.output,
									})}
								</p>
							</li>
						))}
				</ol>
			</details>
		</section>
	);
}
