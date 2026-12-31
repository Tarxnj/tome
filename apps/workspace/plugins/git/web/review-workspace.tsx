import { useEffect, useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check } from "typebox/value";
import { useLabels } from "@/lib/language";
import { requestData } from "@/lib/http-client";
import { Button, Input } from "@/components/ui/primitives";
import { ComparisonSchema, ReviewHistorySchema, ReviewSelectionSchema, type ReviewSelection } from "../review-contract";
import { ReviewFile, reviewEndpoint, revisionLabel, selectionParams } from "./review-file";

function savedSelection(key: string) {
	try {
		const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
		if (Check(ReviewSelectionSchema, value) && value.kind === "commits") return value;
	} catch {
		/* Storage can be unavailable in a private browser. */
	}
	return undefined;
}

function savedReview(key: string) {
	try {
		const value = localStorage.getItem(key) ?? "";
		return /^[a-f0-9]{64}$/.test(value) ? value : "";
	} catch {
		return "";
	}
}

function savedFile(key: string) {
	try {
		const value = localStorage.getItem(key) ?? "";
		return value.length <= 4096 ? value : "";
	} catch {
		return "";
	}
}

export function ReviewWorkspace({
	url,
	refresh,
	active,
	onSelect,
}: {
	url: string;
	refresh: string;
	active: boolean;
	onSelect: () => void;
}) {
	const t = useLabels();
	const fields = useId();
	const endpoint = reviewEndpoint(url);
	const storageKey = `tome.git-comparison.${endpoint}`;
	const reviewKey = `tome.git-review.${endpoint}`;
	const fileKey = `tome.git-review-file.${endpoint}`;
	const [selection, select] = useState<ReviewSelection | undefined>(() => savedSelection(storageKey));
	const [comparisonOpen, showComparison] = useState(!!selection);
	const [base, setBase] = useState(selection?.kind === "commits" ? selection.base : "");
	const [head, setHead] = useState(selection?.kind === "commits" ? selection.head : "HEAD");
	const [path, setPath] = useState(() => savedFile(fileKey));
	const [previous, setPrevious] = useState(() => savedReview(reviewKey));
	const [requestedThread, requestThread] = useState<string>();
	const [historyOpen, showHistory] = useState(false);
	const compare = useMutation({
		mutationFn: () =>
			requestData(
				ComparisonSchema,
				`${endpoint}&base=${encodeURIComponent(base.trim())}&head=${encodeURIComponent(head.trim())}`,
			),
		onSuccess: (result) => {
			select(result.selection);
			showComparison(true);
			setPath(result.files[0]?.path ?? "");
			setPrevious("");
			onSelect();
		},
	});
	const comparison = useQuery({
		queryKey: ["git-comparison", endpoint, selection],
		queryFn: ({ signal }) =>
			requestData(ComparisonSchema, endpoint + (selection ? selectionParams(selection) : ""), { signal }),
		enabled: selection?.kind === "commits",
		retry: false,
	});
	const history = useQuery({
		queryKey: ["git-review-history", endpoint],
		queryFn: ({ signal }) => requestData(ReviewHistorySchema, endpoint, { signal }),
		enabled: historyOpen,
		staleTime: 0,
	});
	useEffect(() => {
		try {
			if (selection) localStorage.setItem(storageKey, JSON.stringify(selection));
			else localStorage.removeItem(storageKey);
		} catch {
			/* Previous reviews remain available from the host. */
		}
	}, [selection, storageKey]);
	useEffect(() => {
		try {
			if (previous) localStorage.setItem(reviewKey, previous);
			else localStorage.removeItem(reviewKey);
		} catch {
			/* Saved threads can still be reopened through Previous reviews. */
		}
	}, [previous, reviewKey]);
	useEffect(() => {
		try {
			if (selection && path) localStorage.setItem(fileKey, path);
			else localStorage.removeItem(fileKey);
		} catch {
			/* The file list still verifies the selected path on the host. */
		}
	}, [selection, path, fileKey]);
	function openReview(id: string, thread?: string) {
		requestThread(thread);
		setPrevious(id);
		showComparison(false);
		onSelect();
	}
	const files = comparison.data?.files ?? [];
	const chosen = files.some((file) => file.path === path) ? path : files[0]?.path;
	return (
		<div className="mb-4 space-y-3 border-b border-border pb-3">
			<details open={comparisonOpen} onToggle={(event) => showComparison(event.currentTarget.open)}>
				<summary className="cursor-pointer py-2 text-sm font-medium">{t("Compare revisions")}</summary>
				<form
					className="mt-2 flex flex-wrap items-end gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (base.trim() && head.trim()) compare.mutate();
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
					<Button type="submit" size="sm" disabled={compare.isPending || !base.trim() || !head.trim()}>
						{t("Compare")}
					</Button>
				</form>
				<p className="mt-2 text-xs text-muted-foreground">
					{t("Compare resolves both revisions to commits. The selected commits stay pinned when branches move.")}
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
						{files.map((file) => (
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
						))}
						{comparison.data && !files.length && (
							<p className="text-sm text-muted-foreground">{t("No changed files between these commits.")}</p>
						)}
						{active && chosen && !previous && (
							<ReviewFile
								key={chosen + selectionParams(selection)}
								endpoint={endpoint}
								openReview={openReview}
								source={`${selectionParams(selection)}&file=${encodeURIComponent(chosen)}`}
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
