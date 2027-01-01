import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Type } from "typebox";
import { requestData } from "@/lib/http-client";
import { useLabels } from "@/lib/language";
import { Button } from "@/components/ui/primitives";
import { BranchHistorySchema, type BranchHistory } from "../review-contract";
import { GitPatch } from "./git-patch";

export type CommitRange = { base: string; head: string | null };

type RangeProps = {
	dirty: boolean;
	compare: (range: CommitRange) => void;
};

function RangeList({ history, dirty, compare }: RangeProps & { history: BranchHistory }) {
	const t = useLabels();
	const [anchor, choose] = useState<number>();
	const [last, extend] = useState<number>();
	const { commits, base, more, branch } = history;
	const choices = dirty
		? [{ hash: null, subject: t("Working tree"), parent: commits[0]?.hash ?? base }, ...commits]
		: commits;
	const from = anchor === undefined ? -1 : Math.min(anchor, last ?? anchor);
	const to = anchor === undefined ? -1 : Math.max(anchor, last ?? anchor);
	const first = choices[to];
	const final = choices[from];
	function row(i: number, label: string, hash: string | null) {
		const marked = from <= i && to >= i;
		return (
			<button
				type="button"
				key={hash ?? "worktree"}
				className="dock-row min-h-9 max-sm:min-h-11"
				aria-pressed={marked}
				onClick={(event) => {
					if (anchor === undefined || (last !== undefined && !event.shiftKey)) {
						choose(i);
						extend(undefined);
					} else extend(i);
				}}
			>
				<span
					className={`size-2 shrink-0 rounded-full border ${marked ? "border-foreground bg-foreground" : "border-muted-foreground"}`}
				/>
				{hash && (
					<code dir="ltr" className="text-xs text-muted-foreground">
						{hash.slice(0, 8)}
					</code>
				)}
				<bdi className="truncate">{label}</bdi>
			</button>
		);
	}
	return (
		<>
			<p className="my-2 text-xs text-muted-foreground">
				{commits.length || dirty
					? t("Choose one change or both ends of a range.")
					: t("No changes since this revision.")}
			</p>
			<div className="max-h-60 overflow-y-auto">{choices.map((c, i) => row(i, c.subject, c.hash))}</div>
			{more && (
				<p className="my-2 text-xs text-muted-foreground">{t("Use revision names to compare older commits.")}</p>
			)}
			{(commits.length > 0 || dirty) && (
				<div className="my-2 flex flex-wrap items-center gap-2">
					<Button
						size="sm"
						className="max-sm:min-h-11"
						disabled={!first || !final}
						onClick={() => {
							if (first && final) compare({ base: first.parent, head: final.hash });
						}}
					>
						{t("Compare range")}
					</Button>
					{!more && branch && (
						<Button
							size="sm"
							className="max-sm:min-h-11"
							variant="outline"
							onClick={() => compare({ base, head: dirty ? null : (commits[0]?.hash ?? null) })}
						>
							<bdi className="max-w-48 truncate">{t("Since {branch}", { branch })}</bdi>
						</Button>
					)}
				</div>
			)}
		</>
	);
}

function BranchRanges({ url, dirty, compare }: RangeProps & { url: string }) {
	const t = useLabels();
	const [all, includeAll] = useState(false);
	const history = useQuery({
		queryKey: ["branch-history", url, all],
		queryFn: ({ signal }) =>
			requestData(BranchHistorySchema, `${url}&history=branch${all ? "&all=1" : ""}`, {
				signal,
			}),
		retry: false,
	});
	if (history.error) return <p role="alert">{history.error.message}</p>;
	if (history.isPending) return <p role="status">{t("Reading Git status…")}</p>;
	const rows = history.data;
	return (
		<>
			{(rows.branch || all) && (
				<label className="flex min-h-9 items-center gap-2 max-sm:min-h-11">
					<input
						type="checkbox"
						className="size-4 accent-primary"
						checked={all}
						onChange={(event) => includeAll(event.target.checked)}
					/>
					{t("Include earlier commits")}
				</label>
			)}
			<RangeList
				key={`${rows.base}:${rows.commits[0]?.hash}:${dirty}`}
				history={rows}
				dirty={dirty}
				compare={compare}
			/>
		</>
	);
}

export function CommitPicker({ url, dirty, compare }: RangeProps & { url: string }) {
	const t = useLabels();
	const [expanded, expand] = useState(false);
	const [range, showRange] = useState(false);
	return (
		<details className="text-sm" open={expanded} onToggle={(event) => expand(event.currentTarget.open)}>
			<summary className="cursor-pointer py-2 text-muted-foreground">{t("Recent commits")}</summary>
			{expanded && (
				<>
					<label className="flex min-h-9 items-center gap-2 max-sm:min-h-11">
						<input
							type="checkbox"
							className="size-4 accent-primary"
							checked={range}
							onChange={(e) => showRange(e.target.checked)}
						/>
						{t("Select range")}
					</label>
					{range ? (
						<BranchRanges
							url={url}
							dirty={dirty}
							compare={(choice) => {
								expand(false);
								compare(choice);
							}}
						/>
					) : (
						<Patches url={url} />
					)}
				</>
			)}
		</details>
	);
}

function Patches({ url }: { url: string }) {
	const [selected, select] = useState("");
	const listing = useQuery({
		queryKey: ["commits", url],
		queryFn: ({ signal }) =>
			requestData(Type.Array(Type.Object({ hash: Type.String(), subject: Type.String() })), `${url}&history=1`, {
				signal,
			}),
	});
	return (
		<>
			{listing.error && <p role="alert">{listing.error.message}</p>}
			{listing.data?.map((commit) => (
				<div key={commit.hash}>
					<button
						type="button"
						className="dock-row"
						aria-expanded={selected === commit.hash}
						onClick={() => select(selected === commit.hash ? "" : commit.hash)}
					>
						<code className="text-xs text-primary">{commit.hash.slice(0, 8)}</code>
						<span className="truncate">{commit.subject}</span>
					</button>
					{selected === commit.hash && <Patch path={commit.hash} url={`${url}&commit=${commit.hash}`} />}
				</div>
			))}
		</>
	);
}
function Patch({ url, path }: { url: string; path: string }) {
	const t = useLabels();

	const result = useQuery({
		queryKey: ["patch", url],
		queryFn: () => requestData(Type.Object({ patch: Type.String() }), url),
	});
	if (result.isError) return <p role="alert">{result.error.message}</p>;
	if (!result.data) return <p>{t("Reading diff…")}</p>;
	return <GitPatch patch={result.data.patch} path={path} />;
}
