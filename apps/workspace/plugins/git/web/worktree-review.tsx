import { useLabels } from "@/lib/language";
import {
	WorktreeReviewSchema,
	integrationStrategies,
	type IntegrationStrategy,
	type WorktreeRequest,
	type SubagentRunSummary,
} from "@tome/shared";
import { GitPatch } from "./git-patch";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@/components/ui/primitives";
import { requestJson, requestData } from "@/lib/http-client";
import { useLayout } from "../../workspace/web/layout";

const strategies = {
	"ff-only": ["Fast-forward", "Move the parent branch to the subagent’s commit."],
	merge: ["Merge", "Keep both histories and create a merge commit."],
	squash: ["Squash", "Combine the changes into one new commit on the parent."],
	rebase: ["Rebase and fast-forward", "Rewrite the subagent’s commits on top of the parent, then advance the parent."],
} as const satisfies Record<IntegrationStrategy, readonly [string, string]>;
type Props = { run: SubagentRunSummary; onOpen: (id: string) => void };

export function WorktreeActions({ run, onOpen }: Props) {
	const { administration } = useLayout();
	const t = useLabels();

	const [open, setOpen] = useState(false);
	if (run.checkoutRemoved)
		return <p className="pt-2 text-xs text-muted-foreground">{t("Worktree discarded · branch kept")}</p>;
	if (
		!run.branch ||
		run.parentAgentId !== run.targetAgentId ||
		!administration ||
		run.status === "running" ||
		run.status === "waiting_approval"
	)
		return null;
	return (
		<>
			<Button size="sm" variant="outline" className="ms-1" onClick={() => setOpen(true)}>
				{t("Inspect worktree")}
			</Button>
			{open && <Review run={run} onOpen={onOpen} close={() => setOpen(false)} />}
		</>
	);
}
function Review({ run, close, onOpen }: Props & { close: () => void }) {
	const t = useLabels();

	const client = useQueryClient();
	const [choice, choose] = useState<{ snapshot: string; strategy: IntegrationStrategy }>();
	const [discard, setDiscard] = useState<string>();
	const url =
		`/api/projects/${run.parentAgentId}/git?` +
		new URLSearchParams({ channel: run.parentChannelId, worktree: run.id });
	const review = useQuery({
		queryKey: ["worktree", url],
		queryFn: ({ signal }) => requestData(WorktreeReviewSchema, url, { signal }),
		retry: false,
		gcTime: 0,
		refetchOnWindowFocus: false,
	});
	const action = useMutation({
		mutationFn: (input: WorktreeRequest) => requestJson(url, { method: "POST", body: JSON.stringify(input) }),
		onSuccess: async (_, input) => {
			await Promise.all([
				client.invalidateQueries({ queryKey: ["repository"] }),
				client.invalidateQueries({ queryKey: ["channel", run.parentChannelId] }),
			]);
			if (input.kind === "resolve") {
				close();
				onOpen(run.childChannelId);
			} else if (input.kind === "discard") close();
			else await review.refetch();
		},
	});
	const data = review.data;
	const confirm = discard !== undefined && discard === data?.snapshot;
	const strategy =
		choice && choice.snapshot === data?.snapshot
			? choice.strategy
			: data?.integration === "diverged"
				? "merge"
				: "ff-only";
	const error = action.error ?? review.error;
	const busy = action.isPending || review.isFetching;
	return (
		<Modal
			open
			title={t("Review worktree")}
			maxWidth="max-w-3xl max-sm:p-4"
			onOpenChange={(next) => {
				if (!next && !action.isPending) close();
			}}
		>
			<div className="space-y-3 break-words text-sm">
				<p className="font-mono text-xs text-muted-foreground">
					{run.branch} {data && `· ${data.head.slice(0, 8)} → ${data.branch}`}
				</p>
				{review.isLoading && <p role="status">{t("Checking files…")}</p>}
				{error && (
					<p role="alert" className="text-destructive">
						{error.message}
					</p>
				)}
				{data && (
					<>
						{data.files.length > 0 && (
							<p>
								{t("Local edits ·")} {data.files.join(", ")}
							</p>
						)}
						<div className="max-h-[42dvh] overflow-auto">
							<GitPatch patch={data.patch} />
						</div>
						{!confirm &&
							(data.integrateBlocked ? (
								<p className="text-muted-foreground">{data.integrateBlocked}</p>
							) : (
								<div className="space-y-2">
									<label className="flex items-center justify-between gap-2">
										{t("Integration method")}
										<select
											value={strategy}
											className="max-w-[64%] rounded-lg border border-border bg-background px-2 py-1.5"
											disabled={busy}
											onChange={(event) => {
												const next = integrationStrategies.find((name) => name === event.target.value);
												if (next) {
													action.reset();
													choose({ snapshot: data.snapshot, strategy: next });
												}
											}}
										>
											{integrationStrategies.map((name) =>
												name === "ff-only" && data.integration === "diverged" ? null : (
													<option value={name} key={name}>
														{t(strategies[name][0])}
													</option>
												),
											)}
										</select>
									</label>
									<p className="text-xs text-muted-foreground">{t(strategies[strategy][1])}</p>
								</div>
							))}
						{data.canResolve && !confirm && (data.integration === "conflict" || action.isError) && (
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => action.mutate({ kind: "resolve", snapshot: data.snapshot })}
							>
								{t("Ask agent to resolve in worktree")}
							</Button>
						)}
						{data.discardBlocked && data.discardBlocked !== data.integrateBlocked && <p>{data.discardBlocked}</p>}
						{confirm && (
							<p role="alert">
								{t(
									"Remove this checkout and close the subagent thread and its terminals? Git keeps the branch and its commits.",
								)}
							</p>
						)}
					</>
				)}
				<div className="flex flex-wrap justify-end gap-2 max-sm:[&_button]:min-h-10">
					{(!confirm || !!error) && (
						<Button
							variant="ghost"
							className="max-sm:basis-full"
							disabled={busy}
							onClick={() => {
								setDiscard(undefined);
								action.reset();
								void review.refetch();
							}}
						>
							{t("Refresh")}
						</Button>
					)}
					{confirm && (
						<Button variant="outline" disabled={busy} onClick={() => setDiscard(undefined)}>
							{t("Cancel")}
						</Button>
					)}
					{data && (
						<>
							<Button
								variant="destructive"
								className="max-sm:flex-1"
								disabled={busy || !!error || !!data.discardBlocked}
								onClick={() =>
									confirm
										? action.mutate({ kind: "discard", snapshot: data.snapshot })
										: setDiscard(data.snapshot)
								}
							>
								{confirm ? t("Confirm discard") : t("Discard worktree")}
							</Button>
							{!confirm && (
								<Button
									className="max-sm:flex-1"
									disabled={busy || !!error || !!data.integrateBlocked}
									onClick={() => action.mutate({ kind: "integrate", strategy, snapshot: data.snapshot })}
								>
									{t("Integrate")}
								</Button>
							)}
						</>
					)}
				</div>
			</div>
		</Modal>
	);
}
