import { MachineReviewSchema, MachineReceiptSchema } from "@tome/shared";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MachineReceipt, MachineStatus } from "@tome/shared";
import { request } from "./machine-network";
import { api } from "@/lib/workspace-api";
import { Button } from "@/components/ui/primitives";

export function MoveThread({
	destination,
	channel,
	opened,
}: {
	destination: MachineStatus;
	channel?: string;
	opened: (result: MachineReceipt) => void;
}) {
	const { id: machine, accessId } = destination;
	const cache = useQueryClient();
	const [selected, select] = useState("");
	const id = channel ?? selected;
	const [expanded, expand] = useState(false);
	const channels = useQuery({
		queryKey: ["transfer-chats"],
		queryFn: api.listChannels,
		enabled: expanded && !channel,
		gcTime: 0,
	});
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
	const info = review.data;
	const form = (
		<div className="mt-2 space-y-2">
			<p className="text-xs text-muted-foreground">
				Moves saved messages, their uploads and the local Git project to {machine}. Unsent drafts stay here. The
				original chat stays read-only. Your original files stay in place.
			</p>
			{!channel && (
				<select
					aria-label="Local conversation"
					className="w-full rounded-lg border border-border bg-background p-2"
					value={id}
					disabled={review.isPending || move.isPending}
					onChange={(e) => {
						select(e.target.value);
						review.reset();
						move.reset();
					}}
				>
					<option value="">Select an idle chat</option>
					{channels.data
						?.filter((c) => c.startedBy === "user" && !c.busy && !c.waitingApproval && !c.movedTo)
						.map((c) => (
							<option key={c.id} value={c.id}>
								{c.summary || c.opening || c.name}
							</option>
						))}
				</select>
			)}
			{info ? (
				<div className="space-y-2 break-words">
					<p className="font-medium">
						{info.title} · {info.branch} · {info.head.slice(0, 8)} · {Math.ceil(info.bytes / 1024)} KiB
					</p>
					<p>
						Includes branch history, tracked edits and {info.files.length} new files. Check for secrets in the
						project and its history before sending.
					</p>
					<pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
						{info.attachments?.map((file) => `Upload: ${file.filename} (${file.sizeBytes} bytes)\n`)}
						{info.files.join("\n")}
						{"\n"}
						{info.text}
					</pre>
					<Button disabled={move.isPending} onClick={() => move.mutate(info.digest)}>
						Move to {machine}
					</Button>
					<Button
						variant="ghost"
						disabled={move.isPending}
						onClick={() => {
							review.reset();
							move.reset();
						}}
					>
						Cancel
					</Button>
				</div>
			) : (
				<Button variant="outline" disabled={!id || review.isPending} onClick={() => review.mutate()}>
					Review transfer
				</Button>
			)}
			{(review.error || channels.error || move.error) && (
				<p role="alert" className="text-xs text-destructive">
					{(review.error || channels.error || move.error)?.message}
				</p>
			)}
		</div>
	);
	if (channel) return form;
	return (
		<details open={expanded} onToggle={(e) => expand(e.currentTarget.open)}>
			<summary className="cursor-pointer text-sm font-medium">Move a Git conversation here</summary>
			{form}
		</details>
	);
}
