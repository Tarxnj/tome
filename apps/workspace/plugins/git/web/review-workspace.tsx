import { useEffect, useId, useRef, useState, useImperativeHandle, type Ref } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "typebox/value";
import { useLabels } from "@/lib/language";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { requestData } from "@/lib/http-client";
import { Button, Input } from "@/components/ui/primitives";
import { ComparisonSchema, ReviewHistorySchema, ReviewSelectionSchema, type ReviewSelection } from "../review-contract";
import { ChangedPaths } from "./changed-paths";
import { CommitPicker, type CommitRange } from "./commit-picker";
import { ReviewFile, reviewEndpoint, revisionLabel, selectionParams } from "./review-file";

function savedSelection(key: string) {
	try {
		const value: unknown = JSON.parse(readPreference(key) ?? "null");
		if (Check(ReviewSelectionSchema, value) && value.kind !== "working") return value;
	} catch {
		/* A damaged selection can be replaced without losing any reviews. */
	}
	return undefined;
}

function savedReview(key: string) {
	const value = readPreference(key) ?? "";
	return /^[a-f0-9]{64}$/.test(value) ? value : "";
}

function savedFile(key: string) {
	const value = readPreference(key) ?? "";
	return value.length <= 4096 ? value : "";
}

export function ReviewWorkspace({
	tip,
	dirty,
	openRef,
	url,
	refresh,
	active,
	onSelect,
}: {
	tip: string;
	dirty: boolean;
	url: string;
	refresh: string;
	active: boolean;
	onSelect: () => void;
	openRef: Ref<(id: string, thread: string) => void>;
}) {
	const t = useLabels();
	const fields = useId();
	const comparisonHeading = useRef<HTMLElement>(null);
	const endpoint = reviewEndpoint(url);
	const storageKey = `tome.git-comparison.${endpoint}`;
	const reviewKey = `tome.git-review.${endpoint}`;
	const fileKey = `tome.git-review-file.${endpoint}`;
	const [selection, select] = useState<ReviewSelection | undefined>(() => savedSelection(storageKey));
	const [comparisonOpen, showComparison] = useState(!!selection);
	const [base, setBase] = useState(selection && selection.kind !== "working" ? selection.base : "");
	const [working, setWorking] = useState(selection?.kind === "worktree");
	const cache = useQueryClient();
	const comparisonKey = (value?: ReviewSelection) => [
		"git-comparison",
		endpoint,
		value?.kind === "worktree" ? [value.base, refresh] : value,
	];
	const [head, setHead] = useState(selection?.kind === "commits" ? selection.head : "HEAD");
	const [path, setPath] = useState(() => savedFile(fileKey));
	const [previous, setPrevious] = useState(() => savedReview(reviewKey));
	const [requestedThread, requestThread] = useState<string>();
	const [historyOpen, showHistory] = useState(false);
	const compare = useMutation({
		mutationFn: ({ base, head }: CommitRange) =>
			requestData(
				ComparisonSchema,
				`${endpoint}&base=${encodeURIComponent(base.trim())}&${head === null ? "worktree=1" : `head=${encodeURIComponent(head.trim())}`}`,
			),
	});
	function requestComparison(range: CommitRange) {
		compare.mutate(range, {
			onSuccess(result) {
				cache.setQueryData(comparisonKey(result.selection), result);
				select(result.selection);
				setPath(result.files[0]?.path ?? "");
				setPrevious("");
				onSelect();
			},
		});
	}
	const comparison = useQuery({
		queryKey: comparisonKey(selection),
		queryFn: ({ signal }) =>
			requestData(
				ComparisonSchema,
				endpoint +
					(selection?.kind === "worktree"
						? `&base=${selection.base}&worktree=1`
						: selection
							? selectionParams(selection)
							: ""),
				{ signal },
			),
		enabled: !!selection,
		staleTime: Infinity,
		retry: false,
	});
	const history = useQuery({
		queryKey: ["git-review-history", endpoint],
		queryFn: ({ signal }) => requestData(ReviewHistorySchema, endpoint, { signal }),
		enabled: historyOpen,
		staleTime: 0,
	});
	useEffect(() => {
		writePreference(storageKey, selection ? JSON.stringify(selection) : null);
		writePreference(fileKey, selection && path ? path : null);
	}, [selection, storageKey, fileKey, path]);
	useEffect(() => writePreference(reviewKey, previous || null), [previous, reviewKey]);
	function openReview(id: string, thread?: string) {
		compare.reset();
		requestThread(thread);
		setPrevious(id);
		showComparison(false);
		onSelect();
	}
	useImperativeHandle(openRef, () => openReview);
	const files = comparison.data?.files ?? [];
	const current = comparison.data?.selection;
	const chosen = files.some((file) => file.path === path) ? path : files[0]?.path;
	return (
		<div className="mb-4 space-y-3 border-b border-border pb-3">
			{tip !== "(initial)" && (
				<CommitPicker
					key={tip}
					dirty={dirty}
					url={`${url}&tip=${tip}`}
					compare={(range) => {
						setBase(range.base);
						setHead(range.head ?? "HEAD");
						setWorking(range.head === null);
						showComparison(true);
						comparisonHeading.current?.focus();
						requestComparison(range);
					}}
				/>
			)}
			<details open={comparisonOpen} onToggle={(event) => showComparison(event.currentTarget.open)}>
				<summary ref={comparisonHeading} className="cursor-pointer py-2 text-sm font-medium">
					{t("Compare revisions")}
				</summary>
				<form
					className="mt-2 flex flex-wrap items-end gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (base.trim() && (working || head.trim())) requestComparison({ base, head: working ? null : head });
					}}
				>
					<label
						htmlFor={`${fields}-base`}
						className="min-w-0 flex-1 basis-40 space-y-1 text-xs text-muted-foreground"
					>
						{t("Base revision")}
						<Input
							id={`${fields}-base`}
							value={base}
							maxLength={256}
							placeholder="main"
							onChange={(event) => setBase(event.target.value)}
						/>
					</label>
					{!working && (
						<label
							htmlFor={`${fields}-head`}
							className="min-w-0 flex-1 basis-40 space-y-1 text-xs text-muted-foreground"
						>
							{t("Head revision")}
							<Input
								id={`${fields}-head`}
								value={head}
								maxLength={256}
								placeholder="HEAD"
								onChange={(event) => setHead(event.target.value)}
							/>
						</label>
					)}
					<Button
						type="submit"
						size="sm"
						disabled={compare.isPending || !base.trim() || (!working && !head.trim())}
					>
						{t("Compare")}
					</Button>
					<label className="flex w-full items-center gap-2 py-1 text-sm">
						<input
							type="checkbox"
							className="size-4 accent-primary"
							checked={working}
							onChange={(e) => setWorking(e.target.checked)}
						/>
						{t("Compare with working tree")}
					</label>
				</form>
				<p className="mt-2 text-xs text-muted-foreground">
					{working
						? t("The base stays pinned. Refresh to include the latest edits and new files.")
						: t(
								"Compare resolves both revisions to commits. The selected commits stay pinned when branches move.",
							)}
				</p>
				{compare.isError && (
					<p role="alert" className="mt-2 text-sm text-destructive">
						{compare.error.message}
					</p>
				)}
				{comparison.isError && (
					<p role="alert" className="mt-2 text-sm text-destructive">
						{comparison.error.message}
					</p>
				)}
				{selection && (
					<div className="mt-2">
						<div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
							<span>
								{t("Compared files")} · {files.length}
							</span>
							<Button
								size="sm"
								variant="ghost"
								onClick={() => {
									select(undefined);
									compare.reset();
									setPath("");
									showComparison(false);
								}}
							>
								{t("Clear comparison")}
							</Button>
						</div>
						<ChangedPaths key={selectionParams(selection)} files={files} label={t("Compared files")}>
							{(file) => (
								<button
									type="button"
									key={file.path}
									className="dock-row min-w-0"
									aria-pressed={active && file.path === chosen && !previous}
									onClick={() => {
										setPath(file.path);
										setPrevious("");
										onSelect();
									}}
								>
									<span className="font-mono text-primary">{file.status}</span>
									<span className="min-w-0 break-all">{file.path}</span>
								</button>
							)}
						</ChangedPaths>
						{comparison.data && !files.length && (
							<p className="text-sm text-muted-foreground">
								{current?.kind === "worktree"
									? t("No changes since this revision.")
									: t("No changed files between these commits.")}
							</p>
						)}
						{active && chosen && current && !previous && (
							<ReviewFile
								key={chosen + selectionParams(current)}
								endpoint={endpoint}
								openReview={openReview}
								source={`${selectionParams(current)}&file=${encodeURIComponent(chosen)}`}
								{...(current.kind === "worktree" && {
									refreshWorking: async () => {
										const result = await comparison.refetch();
										return (
											result.data?.selection.kind === "worktree" &&
											result.data.selection.snapshot !== current.snapshot
										);
									},
								})}
								refresh={refresh}
							/>
						)}
					</div>
				)}
			</details>
			<details onToggle={(event) => showHistory(event.currentTarget.open)}>
				<summary className="cursor-pointer py-2 text-sm text-muted-foreground">{t("Previous reviews")}</summary>
				{history.isError && (
					<p role="alert" className="text-sm text-destructive">
						{history.error.message}
					</p>
				)}
				{history.data?.length === 0 && (
					<p className="text-sm text-muted-foreground">{t("No saved review threads in this conversation.")}</p>
				)}
				{history.data?.map((review) => (
					<button
						type="button"
						key={review.id}
						className="dock-row min-w-0 flex-wrap"
						aria-pressed={active && previous === review.id}
						onClick={() => openReview(review.id)}
					>
						<span className="min-w-0 flex-1 break-all text-start">{review.path}</span>
						<code className="text-[11px]">{revisionLabel(review.selection)}</code>
						<span className="text-xs text-muted-foreground">
							{review.total === 1
								? t("{open} open · 1 thread", { open: review.open })
								: t("{open} open · {total} threads", { open: review.open, total: review.total })}
						</span>
					</button>
				))}
			</details>
			{active && previous && (
				<div>
					<Button variant="ghost" size="sm" onClick={() => setPrevious("")}>
						{t("Close previous review")}
					</Button>
					<ReviewFile
						key={previous}
						requestedThread={requestedThread}
						endpoint={endpoint}
						openReview={openReview}
						source={`&id=${previous}`}
						refresh={refresh}
					/>
				</div>
			)}
		</div>
	);
}
