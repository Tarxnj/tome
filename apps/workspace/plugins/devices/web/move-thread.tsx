import { useLabels } from "@/lib/language";
import { MachineReviewSchema, MachineReceiptSchema, type MachineReceipt, type MachineStatus } from "@tome/shared";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type Directory, request } from "./machine-network";
import { api } from "@/lib/workspace-api";
import { Button } from "@/components/ui/primitives";

function fileLabel(name: string) {
	return JSON.stringify(name).slice(1, -1);
}

export function MoveThread({
	destination,
	pending,
	channel,
	opened,
}: {
	destination: MachineStatus;
	pending?: Directory["pending"];
	channel?: string;
	opened: (result: MachineReceipt) => void;
}) {
	const t = useLabels();

	const { id: machine, accessId } = destination;
	const cache = useQueryClient();
	const [selected, select] = useState("");
	const [expanded, expand] = useState(false);
	const channels = useQuery({
		queryKey: ["transfer-chats"],
		queryFn: api.listChannels,
		enabled: expanded && !channel,
		gcTime: 0,
	});
	const moving = new Set(pending?.map(({ id }) => id));
	const choices = channels.data?.filter(
		(c) =>
			c.startedBy === "user" && !c.busy && !c.waitingApproval && !c.movedTo && !c.movePending && !moving.has(c.id),
	);
	const id = channel ?? (choices?.some((c) => c.id === selected) ? selected : "");
	const review = useMutation({ mutationFn: () => request(MachineReviewSchema, { action: "review", id, machine }) });
	const move = useMutation({
		mutationKey: ["move-thread", id],
		onSettled: () => {
			void cache.invalidateQueries({ queryKey: ["channel", id] });
			void cache.invalidateQueries({ queryKey: ["bootstrap"] });
			void cache.invalidateQueries({ queryKey: ["owner-machines"] });
			void cache.invalidateQueries({ queryKey: ["transfer-chats"] });
		},
		mutationFn: (digest: string) => request(MachineReceiptSchema, { action: "move", machine, accessId, id, digest }),
		onSuccess: (result) => {
			opened(result);
			review.reset();
			select("");
			expand(false);
		},
		retry: false,
	});
	const info = id && review.data;
	const error = channels.error || (id && (review.error || move.error));
	const form = (
		<div className="mt-2 space-y-2">
			<p className="text-xs text-muted-foreground">
				{t(
					"Moves saved messages, their uploads and the local Git project to {machine}. Unsent drafts stay here. The original chat stays read-only. Your original files stay in place.",
					{ machine },
				)}
			</p>
			{!channel && (
				<select
					aria-label={t("Chat to move")}
					className="w-full rounded-lg border border-border bg-background p-2"
					value={id}
					disabled={review.isPending || move.isPending}
					onChange={(e) => {
						select(e.target.value);
						review.reset();
						move.reset();
					}}
				>
					<option value="">{t("Select an idle chat")}</option>
					{choices?.map((c) => (
						<option key={c.id} value={c.id}>
							{c.summary || c.opening || c.name}
						</option>
					))}
				</select>
			)}
			{info ? (
				<div className="space-y-2 break-words">
					<p className="font-medium">
						{info.title} · {info.branch} · {info.head.slice(0, 8)} · {Math.ceil(info.bytes / 1024)} {t("KiB")}
					</p>
					<p>
						{t(
							"Includes branch history, tracked edits and {count} new files. Check for secrets in the project and its history before sending.",
							{ count: info.files.length },
						)}
					</p>
					<p className="text-xs text-muted-foreground">
						{t("The destination uses its own credentials, model and permissions.")}
					</p>
					<p className="font-medium">{t("Messages: {count}", { count: info.messages })}</p>
					<pre dir="auto" className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
						{[
							...info.staged.map((name) => t("Staged: {file}", { file: fileLabel(name) })),
							...info.unstaged.map((name) => t("Unstaged: {file}", { file: fileLabel(name) })),
							...info.files.map((name) => t("New file: {file}", { file: fileLabel(name) })),
							...info.attachments.map((file) =>
								t("Upload: {file} ({bytes} bytes)", {
									file: fileLabel(file.filename),
									bytes: String(file.sizeBytes),
								}),
							),
							"",
						].join("\n")}
						{info.text}
					</pre>
					<Button disabled={move.isPending} onClick={() => move.mutate(info.digest)}>
						{t("Move to {machine}", { machine })}
					</Button>
					<Button
						variant="ghost"
						disabled={move.isPending}
						onClick={() => {
							review.reset();
							move.reset();
						}}
					>
						{t("Cancel")}
					</Button>
				</div>
			) : (
				<Button variant="outline" disabled={!id || review.isPending} onClick={() => review.mutate()}>
					{t("Review transfer")}
				</Button>
			)}
			{error && (
				<p role="alert" className="text-xs text-destructive">
					{error.message}
				</p>
			)}
		</div>
	);
	if (channel) return form;
	return (
		<details open={expanded} onToggle={(e) => expand(e.currentTarget.open)}>
			<summary className="cursor-pointer text-sm font-medium">{t("Move a Git conversation here")}</summary>
			{form}
		</details>
	);
}
