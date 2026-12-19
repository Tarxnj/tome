import { Type } from "typebox";
import { useId, useRef } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button, Input, Textarea, Modal } from "@/components/ui/primitives";
import { requestJson, requestData } from "@/lib/http-client";

const ScheduledJobSchema = Type.Object({
	id: Type.String(),
	content: Type.String(),
	dueAt: Type.Number(),
	everyMinutes: Type.Union([Type.Number(), Type.Null()]),
	status: Type.String(),
	attempts: Type.Number(),
	checkAt: Type.Union([Type.Number(), Type.Null()]),
});
const repeats: Record<number, string> = { 0: "Once", 60: "Every hour", 1440: "Every 24 hours", 10080: "Every 7 days" };
const labels: Record<string, string> = {
	queued: "Scheduled",
	admitting: "Starting",
	running: "In progress",
	delivering: "Sending",
	sent: "Delivered",
	cancelled: "Cancelled",
	done: "Completed",
	failed: "Stopped",
};

export function Schedule({ channelId, close }: { channelId: string; close: () => void }) {
	const base = useId();
	const pending = useRef<{ key: string; id: string } | null>(null);
	const path = `/api/channels/${channelId}/inbox`;
	const list = useQuery({
		queryKey: ["inbox", channelId],
		queryFn: () => requestData(Type.Array(ScheduledJobSchema), path),
		refetchInterval: 5000,
	});
	const form = useRef<HTMLFormElement>(null);
	const mutation = useMutation({
		mutationFn: ({ suffix, body }: { suffix: string; body?: object }) =>
			requestJson(path + suffix, { method: "POST", body: JSON.stringify(body ?? {}) }),
		onSuccess: async (_, v) => {
			if (!v.suffix) {
				pending.current = null;
				form.current?.reset();
			}
			await list.refetch();
		},
	});
	const error = mutation.error ?? list.error;
	return (
		<Modal
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
			title="Scheduled work"
			description="Tasks run in this chat with its tools and approval settings. Keep the host running."
		>
			<form
				className="grid gap-3 text-sm"
				ref={form}
				onSubmit={(e) => {
					e.preventDefault();
					const data = new FormData(e.currentTarget);
					const at = Date.parse(String(data.get("at")));
					const everyMinutes = Number(data.get("repeat")) || undefined;
					const content = data.get("task");
					const key = JSON.stringify([content, at, everyMinutes]);
					if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
					mutation.mutate({
						suffix: "",
						body: { id: pending.current.id, content, at, everyMinutes },
					});
				}}
			>
				<label htmlFor={`${base}-task`} className="grid gap-1.5">
					Task
					<Textarea
						id={`${base}-task`}
						required
						name="task"
						rows={2}
						maxLength={32000}
						placeholder="Summarize changes since the last check"
					/>
				</label>
				<div className="grid gap-3 sm:grid-cols-[1fr_auto]">
					<label htmlFor={`${base}-start`} className="grid min-w-0 flex-1 gap-1.5">
						Start
						<Input id={`${base}-start`} className="min-w-0" type="datetime-local" name="at" required />
					</label>
					<label className="grid gap-1.5">
						Repeat
						<select name="repeat" className="rounded-md border bg-background px-3 py-2 text-sm">
							{Object.entries(repeats).map(([minutes, label]) => (
								<option key={minutes} value={minutes}>
									{label}
								</option>
							))}
						</select>
					</label>
				</div>
				{error && (
					<p role="alert" className="text-destructive">
						{error.message}
					</p>
				)}
				<Button type="submit" disabled={mutation.isPending} className="justify-self-end">
					Schedule
				</Button>
			</form>
			{list.data?.map((job) => (
				<div className="mt-3 flex items-center gap-3 border-t pt-3 text-sm" key={job.id}>
					<div className="min-w-0 flex-1">
						<p className="line-clamp-2 break-words" title={job.content}>
							{job.content}
						</p>
						<p className="mt-0.5 text-xs text-muted-foreground">
							<span>
								{job.attempts ? (job.checkAt === null ? "Needs attention" : "Retrying") : labels[job.status]}
							</span>
							{job.status === "queued" &&
								` · ${new Date(job.dueAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`}
							{job.everyMinutes && job.status === "queued"
								? ` · ${repeats[job.everyMinutes] ?? `Every ${job.everyMinutes} min`}`
								: null}
						</p>
					</div>
					{job.status === "queued" || job.attempts > 0 ? (
						<Button
							size="sm"
							variant="outline"
							disabled={mutation.isPending}
							onClick={() => mutation.mutate({ suffix: `/${job.id}${job.attempts ? "/retry" : "/cancel"}` })}
						>
							{job.attempts ? "Retry" : "Cancel"}
						</Button>
					) : null}
				</div>
			))}
		</Modal>
	);
}
