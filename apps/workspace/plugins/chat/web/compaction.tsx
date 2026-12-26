import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ChannelDetail } from "@tome/shared";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { RetryStatus, SummaryText } from "./reasoning-summary";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLabels } from "@/lib/language";
import { api } from "@/lib/workspace-api";

export function useCompaction(channelId: string, active: ChannelDetail["compaction"]) {
	const t = useLabels();
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: ["channel", channelId] });
	const { mutateAsync, isPending, data, reset } = useMutation({
		mutationFn: async (instructions: string) => {
			const result = await api.compactChannel(channelId, instructions);
			if (result.status === "failed") {
				if (result.cancelled) return t("Compaction cancelled.");
				throw new Error(result.error || t("Context compaction failed."));
			}
			if (result.status === "skipped") return t("Nothing to compact yet.");
			if (result.status === "queued") return t("Summary ready. It will apply at the next step.");
			return t("Context compacted");
		},
		onSettled: refresh,
	});
	const cancel = useMutation({
		mutationFn: (runId: string) => api.cancelCompaction(channelId, runId),
		onSettled: refresh,
	});
	useEffect(() => {
		if (!data) return;
		const timer = setTimeout(reset, 4500);
		return () => clearTimeout(timer);
	}, [data, reset]);

	const manual = isPending || active?.mode === "manual";
	const running = manual || !!active;
	const runId = active?.mode === "manual" && active.runId;
	const cancelling = cancel.isPending && cancel.variables === runId;
	return {
		running,
		sendPaused: manual,
		start: async (instructions: string) => {
			if (!running) await mutateAsync(instructions);
		},
		status: (
			<div role="status" aria-live="polite" aria-atomic="true" className="min-w-0 text-[13px] text-muted-foreground">
				{running ? (
					<div className="flex items-center gap-2 px-2 py-1">
						<span
							aria-hidden="true"
							className="size-3.5 shrink-0 rounded-full border-2 border-muted-foreground/30 border-t-foreground motion-safe:animate-spin"
						/>
						<div className="min-w-0 flex-1">
							<span className="font-medium text-foreground">{t("Compacting context…")}</span>{" "}
							<span>
								{active?.retryAt !== undefined ? (
									<RetryStatus key={active.retryAt} retryAt={active.retryAt} />
								) : manual ? (
									t("Keep typing. You can send when it finishes.")
								) : active?.mode === "blocking" ? (
									t("The reply will resume automatically.")
								) : (
									t("Running in the background.")
								)}
							</span>
						</div>
						{runId && (
							<button
								type="button"
								aria-label={t("Cancel compaction")}
								disabled={cancelling}
								className="min-h-8 shrink-0 cursor-pointer rounded-lg px-2 font-medium text-foreground hover:bg-accent disabled:cursor-wait disabled:opacity-60 pointer-coarse:min-h-10"
								onClick={() => cancel.mutate(runId)}
							>
								{cancelling ? t("Cancelling…") : t("Cancel")}
							</button>
						)}
					</div>
				) : data ? (
					<p className="px-2 py-1">{data}</p>
				) : null}
				{runId && cancel.variables === runId && cancel.error && (
					<p role="alert" className="px-2 text-destructive">
						{cancel.error.message}
					</p>
				)}
			</div>
		),
	};
}

export function CompactionSummary({ text }: { text: string }) {
	const t = useLabels();
	const [open, setOpen] = useState(false);
	const details = useRef<HTMLDetailsElement>(null);
	useLayoutEffect(() => {
		if (open) details.current?.scrollIntoView({ block: "nearest" });
	}, [open]);
	return (
		<details
			ref={details}
			onToggle={(e) => setOpen(e.currentTarget.open)}
			className="tool-line scroll-my-3 rounded-xl border border-border bg-secondary/35 px-3.5 py-2.5 text-xs"
		>
			<summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-muted-foreground hover:text-foreground select-none">
				<HugeiconsIcon
					className="tool-line-chevron transition-transform duration-150"
					icon={ArrowRight01Icon}
					size={12}
				/>
				<span>{t("Context compacted")}</span>
			</summary>
			{open && (
				<div className="mt-2 border-t border-border pt-2 text-[13px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
					<SummaryText text={text} />
				</div>
			)}
		</details>
	);
}
