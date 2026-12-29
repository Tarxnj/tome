import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLabels, useLanguage } from "@/lib/language";
import { requestData } from "@/lib/http-client";
import { Button, Input, Textarea } from "@/components/ui/primitives";
import {
	reviewHunk,
	ReviewSchema,
	type Review,
	type ReviewAction,
	type ReviewAnchor,
	type ReviewSelection,
} from "../review-contract";
import { fileChanges } from "../../coding/web/patches";
import { GitPatch } from "./git-patch";
const FileDiff = lazy(() => import("../../coding/web/file-diff"));

export function reviewEndpoint(url: string) {
	const [path, query] = url.split("?");
	return `${path}/reviews?${query ?? ""}`;
}
export function selectionParams(selection: ReviewSelection) {
	return selection.kind === "commits"
		? `&base=${selection.base}&head=${selection.head}`
		: `&snapshot=${selection.snapshot}${selection.staged ? "&staged=1" : ""}`;
}
export function revisionLabel(selection: ReviewSelection) {
	return selection.kind === "commits"
		? `${selection.base.slice(0, 8)} → ${selection.head.slice(0, 8)}`
		: selection.snapshot.slice(0, 8);
}
type NewAction = ReviewAction extends infer Action
	? Action extends ReviewAction
		? Omit<Action, "requestId">
		: never
	: never;

function CommentForm({
	range,
	label,
	submit,
	pending,
	cancel,
}: {
	label: string;
	pending: boolean;
	range?: (ReviewAnchor & { end: number }) | undefined;
	submit: (body: string, done: () => void, endLine?: number) => void;
	cancel?: () => void;
}) {
	const t = useLabels();
	const [text, setText] = useState("");
	const endLineId = useId();
	const form = useRef<HTMLFormElement>(null);
	const focus = !!cancel;
	useEffect(() => {
		if (focus) form.current?.querySelector("textarea")?.focus();
	}, [focus]);
	return (
		<form
			ref={form}
			className="mt-2 space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (pending || !text.trim()) return;
				const end = Number(new FormData(event.currentTarget).get("endLine"));
				submit(text.trim(), () => setText(""), range && end > range.line ? end : undefined);
			}}
		>
			{range && range.end > range.line && (
				<label htmlFor={endLineId} className="flex items-center gap-2 text-xs">
					{t("Through line")}
					<Input
						key={`${range.side}:${range.line}`}
						id={endLineId}
						name="endLine"
						type="number"
						className="h-8 w-24 pointer-coarse:h-11"
						min={range.line}
						max={range.end}
						defaultValue={range.line}
						disabled={pending}
						required
					/>
				</label>
			)}
			<Textarea
				aria-label={label}
				value={text}
				maxLength={8000}
				rows={3}
				disabled={pending}
				onChange={(event) => setText(event.target.value)}
			/>
			<div className="flex flex-wrap gap-2">
				<Button type="submit" size="sm" disabled={pending || !text.trim()}>
					{label}
				</Button>
				{cancel && (
					<Button size="sm" variant="ghost" disabled={pending} onClick={cancel}>
						{t("Cancel")}
					</Button>
				)}
			</div>
		</form>
	);
}

function Comments({
	review,
	endpoint,
	accept,
}: {
	review: Review;
	endpoint: string;
	accept: (review: Review) => void;
}) {
	const { t, locale } = useLanguage();
	const cache = useQueryClient();
	const [anchor, select] = useState<ReviewAnchor>();
	const [reply, setReply] = useState<string>();
	const [selected, setSelected] = useState<Record<string, number>>({});
	const threads = review.threads
		.filter((item) => selected[item.id] === item.version)
		.map(({ id, version }) => ({ id, version }));
	const canSend = threads.length > 0 && threads.length <= 32;
	const retries = useRef(new Map<string, string>());
	const change = useMutation({
		mutationFn: (action: ReviewAction) =>
			requestData(ReviewSchema, endpoint, { method: "POST", body: JSON.stringify(action) }),
		onSuccess: (result, action) => {
			for (const [payload, id] of retries.current) {
				if (id === action.requestId) retries.current.delete(payload);
			}
			accept(result);
			if (action.kind === "send") {
				setSelected({});
				void cache.invalidateQueries({ queryKey: ["git-review", endpoint] });
			}
			void cache.invalidateQueries({ queryKey: ["git-review-history", endpoint] });
		},
	});
	function send(action: NewAction, done?: () => void) {
		const payload = JSON.stringify(action);
		let requestId = retries.current.get(payload);
		if (!requestId) {
			requestId = crypto.randomUUID();
			retries.current.set(payload, requestId);
		}
		change.mutate({ ...action, requestId }, done ? { onSuccess: done } : {});
	}
	const counts: Record<string, number> = {};
	for (const thread of review.threads) {
		const key = `${thread.anchor.side}:${thread.anchor.line}`;
		counts[key] = (counts[key] ?? 0) + 1;
	}
	const changes = fileChanges(review.patch);
	const section = anchor && changes && reviewHunk(changes.hunks, anchor);
	function lineLabel({ side, line, endLine }: ReviewAnchor, thread = false) {
		if (endLine && endLine > line) {
			if (thread)
				return side === "old"
					? t("Thread on old lines {line}–{endLine}", { line, endLine })
					: t("Thread on new lines {line}–{endLine}", { line, endLine });
			return side === "old"
				? t("Old lines {line}–{endLine}", { line, endLine })
				: t("New lines {line}–{endLine}", { line, endLine });
		}
		if (thread)
			return side === "old" ? t("Thread on old line {line}", { line }) : t("Thread on new line {line}", { line });
		return side === "old" ? t("Old line {line}", { line }) : t("New line {line}", { line });
	}
	return (
		<div className="space-y-3">
			{changes ? (
				<Suspense fallback={t("Reading diff…")}>
					<FileDiff path={review.path} changes={changes} onLineSelect={select} commentCounts={counts} />
				</Suspense>
			) : (
				<GitPatch path={review.path} patch={review.patch} />
			)}
			{changes && <p className="text-xs text-muted-foreground">{t("Select a line number to leave a comment.")}</p>}
			{anchor && (
				<section
					className="rounded-lg border border-primary/40 bg-secondary/30 p-3"
					aria-label={t("New review thread")}
				>
					<p className="text-xs font-medium">{lineLabel(anchor)}</p>
					<CommentForm
						range={section && { ...anchor, end: section.end }}
						label={t("Add comment")}
						pending={change.isPending}
						cancel={() => select(undefined)}
						submit={(body, done, endLine) =>
							send(
								{
									kind: "comment",
									selection: review.selection,
									path: review.path,
									anchor: endLine ? { ...anchor, endLine } : anchor,
									body,
								},
								() => {
									done();
									select(undefined);
								},
							)
						}
					/>
				</section>
			)}
			{review.threads.length > 0 && (
				<section aria-label={t("Review threads")} className="space-y-3">
					{review.threads.map((thread) => (
						<article
							key={thread.id}
							className="rounded-lg border border-border bg-card p-3"
							aria-label={lineLabel(thread.anchor, true)}
						>
							<div className="flex flex-wrap items-center gap-2 text-xs">
								<label className="me-auto inline-flex min-h-8 cursor-pointer items-center gap-2 font-medium">
									<input
										type="checkbox"
										className="size-4 accent-current"
										checked={selected[thread.id] === thread.version}
										disabled={change.isPending}
										onChange={(event) => {
											const checked = event.currentTarget.checked;
											setSelected((current) => ({ ...current, [thread.id]: checked ? thread.version : 0 }));
										}}
									/>
									<span className="sr-only">{t("Send to agent")} · </span>
									{lineLabel(thread.anchor)}
								</label>
								<span className="text-muted-foreground">{thread.resolved ? t("Resolved") : t("Open")}</span>
								<Button
									size="sm"
									variant="ghost"
									disabled={change.isPending}
									onClick={() =>
										send({
											kind: "resolve",
											review: review.id,
											thread: thread.id,
											version: thread.version,
											resolved: !thread.resolved,
										})
									}
								>
									{thread.resolved ? t("Reopen thread") : t("Resolve thread")}
								</Button>
							</div>
							<pre className="my-2 overflow-auto whitespace-pre-wrap break-all rounded bg-secondary/60 px-2 py-1 font-mono text-xs">
								{thread.quote}
							</pre>
							{thread.posts.map((post) => (
								<div key={post.id} className="border-t border-border py-2 text-sm">
									<p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{post.body}</p>
									<time
										className="text-[11px] text-muted-foreground"
										dateTime={new Date(post.at).toISOString()}
									>
										{post.author === "agent" ? t("Agent") : t("You")} ·{" "}
										{new Date(post.at).toLocaleString(locale)}
									</time>
								</div>
							))}
							{reply === thread.id ? (
								<CommentForm
									label={t("Add reply")}
									pending={change.isPending}
									cancel={() => setReply(undefined)}
									submit={(body, done) =>
										send({ kind: "reply", review: review.id, thread: thread.id, body }, () => {
											done();
											setReply(undefined);
										})
									}
								/>
							) : (
								<Button
									size="sm"
									variant="ghost"
									disabled={change.isPending}
									onClick={() => setReply(thread.id)}
								>
									{t("Reply")}
								</Button>
							)}
						</article>
					))}
					<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
						<span className="max-w-sm flex-1 text-xs text-muted-foreground">
							{threads.length > 32
								? t("Choose up to 32 threads.")
								: threads.length
									? t("The agent receives all posts and quoted lines in the selected threads.")
									: t("Select threads to share with this chat’s agent.")}
						</span>
						<Button
							size="sm"
							variant={canSend ? "default" : "outline"}
							disabled={change.isPending || !canSend}
							onClick={() => send({ kind: "send", review: review.id, threads })}
						>
							{threads.length ? t("Send to agent ({count})", { count: threads.length }) : t("Send to agent")}
						</Button>
					</div>
					{change.isSuccess && change.variables.kind === "send" && !threads.length && (
						<p role="status" className="text-xs text-muted-foreground">
							{t("Sent to this chat.")}
						</p>
					)}
				</section>
			)}
			{change.isError && (
				<p role="alert" className="text-sm text-destructive">
					{change.error.message}
				</p>
			)}
		</div>
	);
}

export function ReviewFile({ endpoint, source, refresh }: { endpoint: string; source: string; refresh: string }) {
	const t = useLabels();
	const cache = useQueryClient();
	const queryKey = ["git-review", endpoint, source, refresh];
	const query = useQuery<Review>({
		queryKey,
		placeholderData: (previous, from) =>
			from?.queryKey[1] === endpoint && from.queryKey[2] === source ? previous : undefined,
		queryFn: ({ signal }) => requestData(ReviewSchema, endpoint + source, { signal }),
		retry: false,
		staleTime: 0,
	});
	const review = query.data;
	return (
		<section className="mt-3 min-w-0 space-y-3" aria-label={t("File review")}>
			<div className="flex flex-wrap items-center gap-2 text-xs">
				{review && (
					<>
						<span className="me-auto min-w-0 break-all font-mono">{review.path}</span>
						<code
							title={
								review.selection.kind === "commits"
									? `${review.selection.base} → ${review.selection.head}`
									: review.selection.snapshot
							}
						>
							{revisionLabel(review.selection)}
						</code>
						<span className={review.outdated ? "text-warning" : "text-muted-foreground"}>
							{review.outdated
								? t("Out of date")
								: review.selection.kind === "commits"
									? t("Pinned commits")
									: review.selection.staged
										? t("Staged revision")
										: t("Working revision")}
						</span>
					</>
				)}
				<Button size="sm" variant="ghost" disabled={query.isFetching} onClick={() => void query.refetch()}>
					{t("Refresh review")}
				</Button>
			</div>
			{query.isError && (
				<p role="alert" className="text-sm text-destructive">
					{query.error.message}
				</p>
			)}
			{query.isPending && <p className="text-sm text-muted-foreground">{t("Reading diff…")}</p>}
			{review && (
				<Comments
					key={review.id}
					review={review}
					endpoint={endpoint}
					accept={(value) => cache.setQueryData(queryKey, value)}
				/>
			)}
		</section>
	);
}
