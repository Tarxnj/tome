import { useLabels } from "@/lib/language";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { Type } from "typebox";
import { channelPath } from "../../../web/src/lib/workspace-routes";
import type { ChannelSummary, ModelCatalogue } from "@tome/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HugeiconsIcon } from "@hugeicons/react";
import { GitBranchIcon } from "@hugeicons/core-free-icons";
import { useMemo, useState } from "react";
import { api } from "@/lib/workspace-api";
import { requestData } from "@/lib/http-client";
import { Button, Input, Modal, Textarea } from "@/components/ui/primitives";

export function ParallelThreads({
	approvalMode,
	catalogue,
	url,
	snapshot,
	navigate,
}: {
	approvalMode: ChannelSummary["approvalMode"];
	catalogue: ModelCatalogue;
	url: string;
	snapshot: string;
	navigate: (path: string) => void;
}) {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	const [message, setMessage] = useState("");
	const [filter, search] = useState("");
	const [selected, choose] = useState<string[]>([]);
	const [retryKeys, setRetryKeys] = useState<string[]>([]);
	const { id: profileId } = useWorkspaceScope();
	const cache = useQueryClient();
	const models = useMemo(
		() =>
			catalogue.connections
				.filter((c) => c.ready)
				.flatMap((c) =>
					c.models.map((m) => ({
						label: `${m.label} · ${c.label}`,
						provider: c.id,
						modelId: m.id,
						key: JSON.stringify([c.id, m.id]),
					})),
				),
		[catalogue.connections],
	);
	const chosen = models.filter((m) => selected.includes(m.key));
	const retry = chosen.length === 1 && chosen.some((model) => retryKeys.includes(model.key));
	const launch = useMutation({
		mutationFn: async () => {
			const started = [];
			// Serialize changes to the common repository. Submitted turns execute independently.
			for (const model of chosen) {
				const branch = `run/${crypto.randomUUID().slice(0, 8)}`;
				let project: string | undefined;
				try {
					const tree = await requestData(Type.Object({ id: Type.String() }), url, {
						method: "POST",
						body: JSON.stringify({ kind: "worktree", branch, snapshot }),
					});
					project = tree.id;
					const { channel } = await api.createChannel({
						profileId,
						agentId: tree.id,
						approvalMode,
						provider: model.provider,
						modelId: model.modelId,
						message,
					});
					started.push({ key: model.key, label: model.label, path: channelPath(channel.id) });
				} catch (cause) {
					started.push({
						key: model.key,
						label: model.label,
						path: project ? `/projects/${project}` : undefined,
						error: cause instanceof Error ? cause.message : t("Could not start this thread."),
					});
				}
			}
			await cache.invalidateQueries({ queryKey: ["bootstrap"] });
			return started;
		},
	});
	if (models.length < 2 && !open && !retry) return null;
	return (
		<>
			<button type="button" className="dock-row" onClick={() => setOpen(true)}>
				<HugeiconsIcon icon={GitBranchIcon} size={15} />
				{t("Run in parallel")}
			</button>
			<Modal
				open={open}
				onOpenChange={(next) => {
					if (launch.isPending) return;
					setOpen(next);
					if (!next) {
						if (launch.data) {
							if (launch.data.every((result) => !result.error)) setMessage("");
							const failed = launch.data.filter((result) => !result.path).map((result) => result.key);
							setRetryKeys(failed);
							choose(failed);
						}
						launch.reset();
						search("");
					}
				}}
				title={t("Run in parallel")}
				description={t(
					"Each model gets the same prompt in a new chat and a separate branch from the latest commit. Each run uses its own tokens.",
				)}
			>
				{launch.data ? (
					<div className="space-y-2">
						<p role="status" className="text-sm">
							{t(
								launch.data.length === 1
									? "Started {count} of {total} thread"
									: "Started {count} of {total} threads",
								{ count: launch.data.filter((r) => !r.error).length, total: launch.data.length },
							)}
						</p>
						{launch.data.map((row) => (
							<div key={row.key} className="rounded-lg border p-2 text-sm">
								{row.path ? (
									<Button
										variant="ghost"
										onClick={() => {
											if (row.path) navigate(row.path);
										}}
									>
										{row.label} ↗
									</Button>
								) : (
									row.label
								)}
								{row.error && <p className="text-destructive">{row.error}</p>}
							</div>
						))}
					</div>
				) : (
					<fieldset disabled={launch.isPending} className="space-y-3">
						<Textarea
							aria-label={t("Shared prompt")}
							value={message}
							onChange={(e) => setMessage(e.target.value)}
							placeholder={t("What should each model do?")}
						/>
						{models.length > 8 && (
							<Input
								type="search"
								aria-label={t("Filter models")}
								placeholder={t("Filter models")}
								value={filter}
								onChange={(e) => search(e.target.value)}
							/>
						)}
						<div className="max-h-48 overflow-auto">
							{models
								.filter((m) => m.label.toLowerCase().includes(filter.trim().toLowerCase()))
								.map((m) => (
									<label key={m.key} className="dock-row">
										<input
											type="checkbox"
											checked={selected.includes(m.key)}
											onChange={(e) =>
												choose(
													e.target.checked ? [...selected, m.key] : selected.filter((k) => k !== m.key),
												)
											}
										/>
										{m.label}
									</label>
								))}
						</div>
						<Button disabled={!message.trim() || (!retry && chosen.length < 2)} onClick={() => launch.mutate()}>
							{launch.isPending
								? t("Starting…")
								: retry
									? t("Retry thread")
									: t("Start {count} threads", { count: chosen.length })}
						</Button>
					</fieldset>
				)}
			</Modal>
		</>
	);
}
