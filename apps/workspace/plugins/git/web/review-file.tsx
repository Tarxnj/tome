import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLabels } from "@/lib/language";
import { requestData } from "@/lib/http-client";
import { Button, Textarea } from "@/components/ui/primitives";
import {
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
	label,
	submit,
	pending,
	cancel,
}: {
	label: string;
	pending: boolean;
	submit: (body: string, done: () => void) => void;
	cancel?: () => void;
}) {
	const t = useLabels();
	const [text, setText] = useState("");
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
				if (!pending && text.trim()) submit(text.trim(), () => setText(""));
			}}
		>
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
	const t = useLabels();
	const cache = useQueryClient();
	const [anchor, select] = useState<ReviewAnchor>();
	const [reply, setReply] = useState<string>();
	const retries = useRef(new Map<string, string>());
	const change = useMutation({
		mutationFn: (action: ReviewAction) =>
			requestData(ReviewSchema, endpoint, { method: "POST", body: JSON.stringify(action) }),
		onSuccess: (result, action) => {
			for (const [payload, id] of retries.current) {
				if (id === action.requestId) retries.current.delete(payload);
			}
			accept(result);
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
					<p className="text-xs font-medium">
						{anchor.side === "old"
							? t("Old line {line}", { line: anchor.line })
							: t("New line {line}", { line: anchor.line })}
					</p>
					<CommentForm
						label={t("Add comment")}
						pending={change.isPending}
						cancel={() => select(undefined)}
						submit={(body, done) =>
							send({ kind: "comment", selection: review.selection, path: review.path, anchor, body }, () => {
								done();
								select(undefined);
							})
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
							aria-label={
								thread.anchor.side === "old"
									? t("Thread on old line {line}", { line: thread.anchor.line })
									: t("Thread on new line {line}", { line: thread.anchor.line })
							}
						>
							<div className="flex flex-wrap items-center gap-2 text-xs">
								<span className="mr-auto font-medium">
									{thread.anchor.side === "old"
										? t("Old line {line}", { line: thread.anchor.line })
										: t("New line {line}", { line: thread.anchor.line })}
								</span>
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
										{new Date(post.at).toLocaleString()}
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
	const query = useQuery({
		queryKey,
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
						<span className="mr-auto min-w-0 break-all font-mono">{review.path}</span>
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
