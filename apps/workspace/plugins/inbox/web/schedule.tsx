import { useLabels } from "@/lib/language";
import type { Label } from "@/languages/labels";
import { Type } from "typebox";
import { useId, useRef, useState } from "react";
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
const SchedulePageSchema = Type.Object({
	jobs: Type.Array(ScheduledJobSchema),
	next: Type.Union([Type.String(), Type.Null()]),
});
const repeats: Record<number, Label> = { 0: "Once", 60: "Every hour", 1440: "Every 24 hours", 10080: "Every 7 days" };
const labels = new Map<string, Label>(
	Object.entries({
		queued: "Scheduled",
		admitting: "Starting",
		running: "In progress",
		delivering: "Sending",
		sent: "Delivered",
		cancelled: "Cancelled",
		done: "Completed",
		failed: "Stopped",
	} as const),
);

function scheduleDraft(form: HTMLFormElement) {
	const data = new FormData(form);
	return {
		content: data.get("task"),
		at: Date.parse(String(data.get("at"))),
		everyMinutes: Number(data.get("repeat")) || undefined,
	};
}

export function Schedule({
	channelId,
	close,
	title,
	cancelOnly = false,
}: {
	channelId: string;
	close: () => void;
	title?: string;
	cancelOnly?: boolean;
}) {
	const t = useLabels();

	const base = useId();
	const pending = useRef<{ key: string; id: string } | null>(null);
	const path = `/api/channels/${channelId}/inbox`;
	const [pages, setPages] = useState<string[]>([]);
	const cursor = pages.at(-1) ?? "";
	const list = useQuery({
		queryKey: ["inbox", channelId, cursor],
		queryFn: ({ signal }) =>
			requestData(SchedulePageSchema, `${path}?cursor=${encodeURIComponent(cursor)}`, { signal }),
		staleTime: 0,
		gcTime: 0,
		refetchInterval: 5000,
	});
	const next = list.data?.next;
	const form = useRef<HTMLFormElement>(null);
	const mutation = useMutation({
		mutationFn: ({ suffix, body }: { suffix: string; body?: object }) =>
			requestJson(path + suffix, { method: "POST", body: JSON.stringify(body ?? {}) }),
		onSuccess: async (_, v) => {
			if (!v.suffix) {
				if (form.current && pending.current?.key === JSON.stringify(scheduleDraft(form.current)))
					form.current.reset();
				pending.current = null;
				if (cursor) {
					setPages([]);
					return;
				}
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
			title={t("Scheduled work")}
			description={
				cancelOnly
					? t("Queued tasks for “{title}” stay on this host. You can cancel them here.", {
							title: title ?? t("Untitled chat"),
						})
					: title
						? t("Tasks run in “{title}” with its tools and approval settings. Keep the host running.", { title })
						: t("Tasks run in this chat with its tools and approval settings. Keep the host running.")
			}
		>
			{!cancelOnly && (
				<form
					className="grid gap-3 text-sm"
					ref={form}
					onSubmit={(e) => {
						e.preventDefault();
						const draft = scheduleDraft(e.currentTarget);
						const key = JSON.stringify(draft);
						if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
						mutation.mutate({
							suffix: "",
							body: { id: pending.current.id, ...draft },
						});
					}}
				>
					<label htmlFor={`${base}-task`} className="grid gap-1.5">
						{t("Task")}
						<Textarea
							id={`${base}-task`}
							required
							name="task"
							rows={2}
							maxLength={32000}
							placeholder={t("Summarize changes since the last check")}
						/>
					</label>
					<div className="grid gap-3 sm:grid-cols-[1fr_auto]">
						<label htmlFor={`${base}-start`} className="grid min-w-0 flex-1 gap-1.5">
							{t("Start")}
							<Input id={`${base}-start`} className="min-w-0" type="datetime-local" name="at" required />
						</label>
						<label className="grid gap-1.5">
							{t("Repeat")}
							<select name="repeat" className="rounded-md border bg-background px-3 py-2 text-sm">
								{Object.entries(repeats).map(([minutes, label]) => (
									<option key={minutes} value={minutes}>
										{t(label)}
									</option>
								))}
							</select>
						</label>
					</div>
					<Button type="submit" disabled={mutation.isPending} className="justify-self-end">
						{t("Schedule")}
					</Button>
				</form>
			)}
			{error && (
				<p role="alert" className="mt-3 text-sm text-destructive">
					{error.message}
				</p>
			)}
			{(cursor || next) && (
				<div className="mt-3 flex flex-wrap items-center justify-between gap-2">
					<Button
						size="sm"
						variant="outline"
						disabled={!cursor || mutation.isPending}
						onClick={() => setPages(pages.slice(0, -1))}
					>
						{t("Previous page")}
					</Button>
					<span
						role="status"
						className="order-first basis-full text-center text-xs text-muted-foreground sm:order-none sm:basis-auto"
					>
						{t("Page {page}", { page: pages.length + 1 })}
					</span>
					<Button
						size="sm"
						variant="outline"
						disabled={!next || mutation.isPending}
						onClick={() => next && setPages([...pages, next])}
					>
						{t("Next page")}
					</Button>
				</div>
			)}
			{list.isPending && (
				<p role="status" className="mt-3 text-sm text-muted-foreground">
					{t("Loading schedule…")}
				</p>
			)}
			{cancelOnly && list.data?.jobs.length === 0 && !cursor && (
				<p role="status" className="text-sm text-muted-foreground">
					{t("No scheduled tasks on this host.")}
				</p>
			)}
			{list.data?.jobs.map((job) => {
				const period = job.everyMinutes ? repeats[job.everyMinutes] : undefined;
				const queued = job.status === "queued";
				const label = cancelOnly && queued ? "Queued" : labels.get(job.status);
				const retry = job.attempts > 0 && ["queued", "admitting", "running", "delivering"].includes(job.status);
				const canRetry = retry && !cancelOnly;
				return (
					<div className="mt-3 flex items-center gap-3 border-t pt-3 text-sm" key={job.id}>
						<div className="min-w-0 flex-1">
							<p className="line-clamp-2 break-words" title={job.content}>
								{job.content}
							</p>
							<p className="mt-0.5 text-xs text-muted-foreground">
								<span>
									{retry
										? job.checkAt === null
											? t("Needs attention")
											: t("Retrying")
										: label
											? t(label)
											: job.status}
								</span>
								{queued &&
									` · ${new Date(job.dueAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`}
								{job.everyMinutes && queued
									? ` · ${period ? t(period) : t("Every {minutes} min", { minutes: job.everyMinutes })}`
									: null}
							</p>
						</div>
						{queued || canRetry ? (
							<div className="flex shrink-0 flex-col gap-1 sm:flex-row">
								{canRetry && (
									<Button
										size="sm"
										variant="outline"
										disabled={mutation.isPending}
										onClick={() => mutation.mutate({ suffix: `/${job.id}/retry` })}
									>
										{t("Retry")}
									</Button>
								)}
								{queued && (
									<Button
										size="sm"
										variant="outline"
										disabled={mutation.isPending}
										onClick={() => mutation.mutate({ suffix: `/${job.id}/cancel` })}
									>
										{t("Cancel")}
									</Button>
								)}
							</div>
						) : null}
					</div>
				);
			})}
		</Modal>
	);
}
