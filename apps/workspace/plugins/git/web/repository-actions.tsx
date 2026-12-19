import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { RepositorySchema } from "@tome/shared";
import { Type } from "typebox";
import { channelPath } from "../../../web/src/lib/workspace-routes";
import { Verification, useRepository } from "./verification";
import { ParallelThreads } from "./parallel-threads";
import type { ChannelSummary, ModelCatalogue } from "@tome/shared";
import { GitBranchIcon, GitCommitIcon, Add01Icon, RefreshIcon, File02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { requestData } from "@/lib/http-client";
import { GitPatch } from "./git-patch";
type RepositoryMode = "changes" | "worktree" | "commit";
type RepositoryAction =
	| { kind: "review" }
	| { kind: "worktree"; branch: string }
	| { kind: "commit"; message: string }
	| { kind: "stage" | "unstage"; path: string };

function RecentCommits({ url, head }: { url: string; head: string }) {
	const [expanded, expand] = useState(false);
	const [selected, select] = useState("");
	const listing = useQuery({
		queryKey: ["commits", url, head],
		queryFn: () =>
			requestData(Type.Array(Type.Object({ hash: Type.String(), subject: Type.String() })), `${url}&history=1`),
		enabled: expanded,
	});
	return (
		<details className="mt-3 text-sm" onToggle={(e) => expand(e.currentTarget.open)}>
			<summary className="cursor-pointer py-2 text-muted-foreground">Recent commits</summary>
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
					{expanded && selected === commit.hash && (
						<Patch path={commit.hash} url={`${url}&commit=${commit.hash}`} />
					)}
				</div>
			))}
		</details>
	);
}
function Patch({ url, path }: { url: string; path: string }) {
	const result = useQuery({
		queryKey: ["patch", url],
		queryFn: () => requestData(Type.Object({ patch: Type.String() }), url),
	});
	if (result.isError) return <p role="alert">{result.error.message}</p>;
	if (!result.data) return <p>Reading diff…</p>;
	return <GitPatch patch={result.data.patch} path={path} />;
}

export function RepositoryActions({
	approvalMode,
	catalogue,
	id,
	channel,
	busy,
	navigate,
}: {
	approvalMode: ChannelSummary["approvalMode"];
	catalogue: ModelCatalogue;
	id: string;
	channel: string;
	busy: boolean;
	navigate: (path: string) => void;
}) {
	const { id: profileId } = useWorkspaceScope();
	const cache = useQueryClient();
	const [mode, open] = useState<RepositoryMode | null>(null);
	const { url, queryKey, query } = useRepository(id, channel, busy, !mode);
	const [text, setText] = useState("");
	const [selection, select] = useState<{ path: string; staged: boolean } | null>(null);
	const repo = query.data;
	const execute = useMutation({
		mutationFn: async (action: RepositoryAction) => {
			const response = await requestData(Type.Union([RepositorySchema, Type.Object({ id: Type.String() })]), url, {
				method: "POST",
				body: JSON.stringify({ ...action, snapshot: repo?.snapshot }),
			});
			if ("id" in response) {
				await cache.invalidateQueries({ queryKey: ["bootstrap"] });
				const { channel } = await api.createChannel({ profileId, agentId: response.id });
				navigate(channelPath(channel.id));
				return;
			}
			cache.setQueryData(queryKey, response);
			void cache.invalidateQueries({ queryKey: ["repository", url], refetchType: "none" });
			setText("");
			select(null);
			if (action.kind === "commit") open(null);
		},
	});
	if (query.isError)
		return (
			<button
				type="button"
				className="dock-row text-warning"
				title={query.error.message}
				onClick={() => void query.refetch()}
			>
				Retry Git status
			</button>
		);
	if (!repo) return null;
	function show(mode: RepositoryMode | null) {
		execute.reset();
		setText("");
		select(null);
		open(mode);
	}
	const staged = repo.files.filter((file) => file.index !== ".");
	const unstaged = repo.files.filter((file) => file.worktree !== ".");
	return (
		<div className="border-t border-border p-1.5">
			<div className="flex items-center">
				<button
					className="dock-row min-w-0 flex-1"
					type="button"
					title="Open repository changes"
					onClick={() => show("changes")}
				>
					<HugeiconsIcon icon={GitBranchIcon} size={15} />
					<span className="truncate">{repo.branch === "(detached)" ? repo.head.slice(0, 9) : repo.branch}</span>
				</button>
				<Button size="icon-sm" variant="ghost" aria-label="Refresh repository" onClick={() => void query.refetch()}>
					<HugeiconsIcon icon={RefreshIcon} size={14} />
				</Button>
			</div>
			<button type="button" className="dock-row" onClick={() => show("worktree")}>
				<HugeiconsIcon icon={Add01Icon} size={15} />
				New worktree
			</button>
			{repo.head !== "(initial)" && (
				<ParallelThreads
					approvalMode={approvalMode}
					catalogue={catalogue}
					url={url}
					snapshot={repo.snapshot}
					navigate={navigate}
				/>
			)}
			<button type="button" className="dock-row" onClick={() => show("commit")}>
				<HugeiconsIcon icon={GitCommitIcon} size={15} />
				Commit <span className="ml-auto text-muted-foreground">{staged.length || ""}</span>
			</button>
			<button type="button" className="dock-row" onClick={() => show("changes")}>
				<HugeiconsIcon icon={File02Icon} size={15} />
				Git changes<span className="ml-auto text-primary">{repo.files.length}</span>
			</button>
			<Modal
				maxWidth={mode === "worktree" ? "max-w-lg" : "max-w-3xl"}
				open={mode !== null}
				onOpenChange={(visible) => {
					if (!visible && !execute.isPending) show(null);
				}}
				title={mode === "worktree" ? "New worktree" : mode === "commit" ? "Commit staged files" : "Git changes"}
				description={repo.branch}
			>
				{mode !== "worktree" && (
					<>
						<div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/40 p-3">
							<Verification repo={repo} />
							{!repo.reviewed && (
								<Button
									variant="outline"
									size="sm"
									disabled={busy || execute.isPending || query.isFetching}
									onClick={() => execute.mutate({ kind: "review" })}
								>
									Mark reviewed
								</Button>
							)}
							<Button
								variant="ghost"
								size="sm"
								onClick={() => {
									select(null);
									execute.reset();
									void query.refetch();
								}}
							>
								Refresh
							</Button>
						</div>
						{repo.files.length === 0 && <p className="text-sm text-muted-foreground">Working tree clean</p>}
						{[true, false].map((isStaged) => {
							const files = isStaged ? staged : unstaged;
							if (!files.length) return null;
							return (
								<section key={String(isStaged)} className="mb-4">
									<h3 className="mb-1 text-xs text-muted-foreground">
										{isStaged ? "Staged" : "Unstaged"} · {files.length}
									</h3>
									{files.map((file) => (
										<div className="flex items-center gap-1" key={file.path}>
											<button
												type="button"
												className="dock-row min-w-0 flex-1"
												onClick={() => select({ path: file.path, staged: isStaged })}
											>
												<span className="font-mono text-primary">
													{isStaged ? file.index : file.worktree}
												</span>
												<span className="truncate">{file.path}</span>
											</button>
											<Button
												className="shrink-0"
												size="sm"
												variant="ghost"
												disabled={busy || execute.isPending}
												onClick={() =>
													execute.mutate({ kind: isStaged ? "unstage" : "stage", path: file.path })
												}
											>
												{isStaged ? "Unstage" : "Stage"}
											</Button>
										</div>
									))}
								</section>
							);
						})}
						{selection && (
							<Patch
								path={selection.path}
								url={
									url +
									"&snapshot=" +
									repo.snapshot +
									"&file=" +
									encodeURIComponent(selection.path) +
									(selection.staged ? "&staged=1" : "")
								}
							/>
						)}
						{mode === "changes" && repo.head !== "(initial)" && <RecentCommits url={url} head={repo.head} />}
						{busy && <p className="text-xs text-muted-foreground">Finish the current work to stage or commit.</p>}
					</>
				)}
				{mode === "worktree" && (
					<p className="text-sm">
						Start a new chat on a new branch from the latest local commit. Uncommitted edits stay in this folder.
					</p>
				)}
				{(mode === "worktree" || staged.length > 0) && (
					<form
						className="mt-3 flex gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							execute.mutate(
								mode === "worktree" ? { kind: "worktree", branch: text } : { kind: "commit", message: text },
							);
						}}
					>
						<Input
							aria-label={mode === "worktree" ? "Branch name" : "Commit message"}
							placeholder={mode === "worktree" ? "feature/short-name" : "Commit message"}
							value={text}
							onChange={(e) => setText(e.target.value)}
						/>
						<Button disabled={!text.trim() || execute.isPending || (mode !== "worktree" && busy)} type="submit">
							{mode === "worktree" ? "Create worktree" : "Commit locally"}
						</Button>
					</form>
				)}
				{execute.isError && (
					<div role="alert" className="mt-2 text-sm text-destructive">
						{execute.error.message}{" "}
						<Button
							variant="ghost"
							onClick={() => {
								execute.reset();
								select(null);
								void query.refetch();
							}}
						>
							Refresh
						</Button>
					</div>
				)}
			</Modal>
		</div>
	);
}
