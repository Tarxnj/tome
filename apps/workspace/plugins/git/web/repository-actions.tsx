import { useLabels } from "@/lib/language";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { RepositorySchema, type GitAction, type ChannelSummary, type ModelCatalogue } from "@tome/shared";
import { Type, type Static } from "typebox";
import { channelPath } from "../../../web/src/lib/workspace-routes";
import { Verification, useRepository } from "./verification";
import { ParallelThreads } from "./parallel-threads";
import { GitBranchIcon, GitCommitIcon, Add01Icon, RefreshIcon, File02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useContext, useState } from "react";
import { ActiveViews } from "@/extensions/conversation-views";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { requestData } from "@/lib/http-client";
import { GitPatch } from "./git-patch";
import { ReviewWorkspace } from "./review-workspace";
import { ReviewFile, reviewEndpoint } from "./review-file";
type RepositoryMode = "changes" | "worktree" | "commit";

function RecentCommits({ url, head }: { url: string; head: string }) {
	const t = useLabels();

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
			<summary className="cursor-pointer py-2 text-muted-foreground">{t("Recent commits")}</summary>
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
	const t = useLabels();

	const result = useQuery({
		queryKey: ["patch", url],
		queryFn: () => requestData(Type.Object({ patch: Type.String() }), url),
	});
	if (result.isError) return <p role="alert">{result.error.message}</p>;
	if (!result.data) return <p>{t("Reading diff…")}</p>;
	return <GitPatch patch={result.data.patch} path={path} />;
}

export function RepositoryActions({
	docked,
	approvalMode,
	catalogue,
	id,
	channel,
	busy,
	navigate,
}: {
	docked: boolean;
	approvalMode: ChannelSummary["approvalMode"];
	catalogue: ModelCatalogue;
	id: string;
	channel: string;
	busy: boolean;
	navigate: (path: string) => void;
}) {
	const t = useLabels();

	const { id: profileId } = useWorkspaceScope();
	const workspace = useContext(ActiveViews);
	const cache = useQueryClient();
	const [mode, open] = useState<RepositoryMode | null>(null);
	const { url, queryKey, query } = useRepository(id, channel, busy, !mode);
	const [text, setText] = useState("");
	const [created, setCreated] = useState<{ id: string; requestId: string }>();
	const [selection, select] = useState<{ path: string; staged: boolean } | null>(null);
	const repo = query.data;
	const execute = useMutation({
		mutationFn: async (action: Static<typeof GitAction>) => {
			const response =
				created ??
				(await requestData(Type.Union([RepositorySchema, Type.Object({ id: Type.String() })]), url, {
					method: "POST",
					body: JSON.stringify(action),
				}));
			if ("id" in response) {
				const tree = created ?? { id: response.id, requestId: crypto.randomUUID() };
				setCreated(tree);
				await cache.invalidateQueries({ queryKey: ["bootstrap"] });
				const { channel } = await api.createChannel({ profileId, agentId: tree.id, requestId: tree.requestId });
				navigate(channelPath(channel.id));
				return;
			}
			cache.setQueryData(queryKey, response);
			void cache.invalidateQueries({ queryKey: ["repository", id], refetchType: "none" });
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
				{t("Retry Git status")}
			</button>
		);
	if (!repo)
		return docked ? null : (
			<p className="p-3 text-sm text-muted-foreground" role="status">
				{query.isPending ? t("Reading Git status…") : t("No Git repository in this project.")}
			</p>
		);
	const { snapshot } = repo;
	function show(mode: RepositoryMode | null) {
		execute.reset();
		setText("");
		setCreated(undefined);
		select(null);
		open(mode);
	}
	const updating = execute.isPending || query.isFetching;
	const cannotSubmit = !text.trim() || updating || (mode !== "worktree" && busy);
	function refresh() {
		select(null);
		execute.reset();
		void query.refetch();
	}
	async function refreshWorking() {
		const { data } = await query.refetch();
		if (!data || data.snapshot === snapshot) return false;
		const file = data.files.find((item) => item.path === selection?.path);
		if (!file || (selection?.staged ? file.index : file.worktree) === ".") select(null);
		return true;
	}
	const staged = repo.files.filter((file) => file.index !== ".");
	const conflicts = repo.files.filter((file) => file.conflict);
	const unstaged = repo.files.filter((file) => !file.conflict && file.worktree !== ".");
	const sections = [
		{ label: t("Conflicts"), files: conflicts, isStaged: false },
		{ label: t("Staged"), files: staged, isStaged: true },
		{ label: t("Unstaged"), files: unstaged, isStaged: false },
	];

	return (
		<div className="p-1.5">
			<div className="flex items-center">
				<button
					className="dock-row min-w-0 flex-1"
					type="button"
					title={t("Open repository changes")}
					onClick={() => show("changes")}
				>
					<HugeiconsIcon icon={GitBranchIcon} size={15} />
					<span className="truncate">{repo.branch === "(detached)" ? repo.head.slice(0, 9) : repo.branch}</span>
				</button>
				<Button
					size="icon-sm"
					variant="ghost"
					aria-label={t("Refresh repository")}
					disabled={updating}
					onClick={refresh}
				>
					<HugeiconsIcon icon={RefreshIcon} size={14} />
				</Button>
			</div>
			<button type="button" className="dock-row" onClick={() => show("worktree")}>
				<HugeiconsIcon icon={Add01Icon} size={15} />
				{t("New worktree")}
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
				{t("Commit")} <span className="ms-auto text-muted-foreground">{staged.length || ""}</span>
			</button>
			<button type="button" className="dock-row" onClick={() => show("changes")}>
				<HugeiconsIcon icon={File02Icon} size={15} />
				{t("Git changes")}
				<span className="ms-auto text-primary">{repo.files.length}</span>
			</button>
			<Modal
				maxWidth={mode === "worktree" ? "max-w-lg" : "max-w-3xl"}
				open={mode !== null}
				onOpenChange={(visible) => {
					if (!visible && !execute.isPending) show(null);
				}}
				title={
					mode === "worktree" ? t("New worktree") : mode === "commit" ? t("Commit staged files") : t("Git changes")
				}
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
									disabled={busy || updating}
									onClick={() => execute.mutate({ kind: "review", snapshot })}
								>
									{t("Mark reviewed")}
								</Button>
							)}
							<Button variant="ghost" size="sm" disabled={updating} onClick={refresh}>
								{t("Refresh")}
							</Button>
						</div>
						{mode === "changes" && (
							<ReviewWorkspace
								key={url}
								url={url}
								refresh={repo.snapshot}
								active={!selection}
								onSelect={() => select(null)}
							/>
						)}
						{repo.merging && <p className="mb-2 text-sm text-warning">{t("Merge in progress")}</p>}
						{conflicts.length > 0 && (
							<p className="mb-2 text-sm">
								{t("Resolve each file in Files or Terminal, then stage the resolution.")}
							</p>
						)}
						{!repo.merging && repo.files.length === 0 && (
							<p className="text-sm text-muted-foreground">{t("Working tree clean")}</p>
						)}
						{sections.map(({ label, files, isStaged }) => {
							if (!files.length) return null;
							return (
								<section key={label} className="mb-4">
									<h3 className="mb-1 text-xs text-muted-foreground">
										{label} · {files.length}
									</h3>
									{files.map((file) => (
										<div className="flex items-center gap-1" key={file.path}>
											<button
												type="button"
												className="dock-row min-w-0 flex-1 disabled:pointer-events-none disabled:opacity-60"
												disabled={updating}
												onClick={() => select({ path: file.path, staged: isStaged })}
											>
												<span className="font-mono text-primary">
													{file.conflict ?? (isStaged ? file.index : file.worktree)}
												</span>
												<span className="truncate">{file.path}</span>
											</button>
											{workspace?.files.root &&
												!isStaged &&
												file.worktree !== "D" &&
												!file.path.includes("\\") && (
													<Button
														variant="ghost"
														size="icon-sm"
														className="shrink-0 pointer-coarse:size-11"
														disabled={updating}
														aria-label={t("Open {file} in Files", { file: file.path })}
														title={t("Open {file} in Files", { file: file.path })}
														onClick={() => {
															show(null);
															workspace.files.go({
																folder: file.path.split("/").slice(0, -1).join("/") || ".",
																file: file.path,
															});
															workspace.select("files");
														}}
													>
														<HugeiconsIcon icon={File02Icon} size={16} />
													</Button>
												)}
											<Button
												className="shrink-0 pointer-coarse:min-h-11"
												size="sm"
												variant="ghost"
												disabled={busy || updating}
												onClick={() =>
													execute.mutate({
														kind: isStaged ? "unstage" : "stage",
														path: file.path,
														snapshot,
													})
												}
											>
												{file.conflict ? t("Stage resolution") : isStaged ? t("Unstage") : t("Stage")}
											</Button>
										</div>
									))}
								</section>
							);
						})}
						{selection && (
							<ReviewFile
								endpoint={reviewEndpoint(url)}
								refreshWorking={refreshWorking}
								refresh={repo.snapshot}
								source={
									"&snapshot=" +
									repo.snapshot +
									"&file=" +
									encodeURIComponent(selection.path) +
									(selection.staged ? "&staged=1" : "")
								}
							/>
						)}
						{mode === "changes" && repo.head !== "(initial)" && <RecentCommits url={url} head={repo.head} />}
						{busy && (
							<p className="text-xs text-muted-foreground">{t("Finish the current work to stage or commit.")}</p>
						)}
					</>
				)}
				{mode === "worktree" && (
					<p className="text-sm">
						{t(
							"Start a new chat on a new branch from the latest local commit. Uncommitted edits stay in this folder.",
						)}
					</p>
				)}
				{(mode === "worktree" || (!conflicts.length && (staged.length > 0 || repo.merging))) && (
					<form
						className="mt-3 flex gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							if (cannotSubmit) return;
							execute.mutate(
								mode === "worktree"
									? { kind: "worktree", branch: text, snapshot }
									: { kind: "commit", message: text, snapshot },
							);
						}}
					>
						<Input
							aria-label={mode === "worktree" ? t("Branch name") : t("Commit message")}
							placeholder={mode === "worktree" ? "feature/short-name" : t("Commit message")}
							disabled={execute.isPending || !!created}
							value={text}
							onChange={(e) => setText(e.target.value)}
						/>
						<Button disabled={cannotSubmit} type="submit">
							{created
								? t("Retry opening chat")
								: mode === "worktree"
									? t("Create worktree")
									: t("Commit locally")}
						</Button>
					</form>
				)}
				{execute.isError && (
					<div role="alert" className="mt-2 text-sm text-destructive">
						{execute.error.message}{" "}
						{!created && (
							<Button variant="ghost" disabled={updating} onClick={refresh}>
								{t("Refresh")}
							</Button>
						)}
					</div>
				)}
			</Modal>
		</div>
	);
}
