import { WorkspaceView } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { ArrowLeft01Icon, File02Icon, Folder01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { RemoteTransfer } from "../../execution/web/remote-transfer";
import { skipToken, useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useContext } from "react";
import { ActiveViews } from "@/extensions/conversation-views";
import { GuideHint, useGuideFile } from "../../home/web/session-guide";
import { FileEditor } from "./file-editor";
import { api } from "@/lib/workspace-api";
import { formatBytes } from "@/lib/display-format";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/primitives";

const FilePreview = lazy(() => import("../../attachments/web/file-preview"));

export function WorkspaceFilesPane({ agentId, channelId }: { agentId: string; channelId: string }) {
	const t = useLabels();

	const files = useContext(ActiveViews)?.files;
	const dirPath = files?.location.folder ?? ".";
	const selectedFile = files?.location.file ?? null;
	const requestedPage = files?.location.page ?? 1;
	const filesQuery = useQuery({
		queryKey: ["workspace-files", agentId, channelId, dirPath, ...(requestedPage > 1 ? [requestedPage] : [])],
		queryFn: () => api.listWorkspaceFiles(agentId, dirPath, channelId, requestedPage),
		staleTime: 0,
		...(requestedPage > 1 && { gcTime: 0 }),
	});
	const page = filesQuery.data?.page ?? requestedPage;
	const pages = filesQuery.data?.pages;

	const previewQuery = useQuery({
		queryKey: ["workspace-file", agentId, channelId, selectedFile],
		queryFn: selectedFile === null ? skipToken : () => api.readWorkspaceFile(agentId, selectedFile, channelId),
	});

	const saved = useGuideFile(channelId, Boolean(previewQuery.data?.version));
	const crumbs = dirPath && dirPath !== "." ? dirPath.split("/").filter(Boolean) : [];

	return (
		<div className="flex h-full flex-col">
			<GuideHint page="files" chat={channelId} />
			<div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1.5 text-xs max-md:text-sm">
				<div className="flex min-w-0 items-center gap-1 overflow-x-auto text-muted-foreground">
					<button
						title={files?.root}
						className="shrink-0 rounded px-1.5 py-0.5 max-md:min-h-11 hover:bg-accent hover:text-foreground cursor-pointer font-medium"
						onClick={() => files?.go({ folder: "." })}
						type="button"
					>
						workspace
					</button>
					{crumbs.map((seg, i) => {
						const target = crumbs.slice(0, i + 1).join("/");
						return (
							<span className="flex shrink-0 items-center gap-1" key={target}>
								<span>/</span>
								<button
									className="rounded px-1 py-0.5 max-md:min-h-11 hover:bg-accent hover:text-foreground cursor-pointer"
									onClick={() => files?.go({ folder: target })}
									type="button"
								>
									{seg}
								</button>
							</span>
						);
					})}
				</div>
				{filesQuery.data?.machine && (selectedFile || filesQuery.data.upload !== false) && (
					<RemoteTransfer
						key={JSON.stringify([filesQuery.data.machine, dirPath, selectedFile])}
						agentId={agentId}
						channelId={channelId}
						machine={filesQuery.data.machine}
						folder={filesQuery.data.path}
						selectedFile={selectedFile}
					/>
				)}
				<Button
					className="col-start-3 max-md:size-11"
					aria-label={selectedFile ? t("Refresh file preview") : t("Refresh workspace files")}
					onClick={() => void (selectedFile ? previewQuery.refetch() : filesQuery.refetch())}
					size="sm"
					variant="ghost"
				>
					<HugeiconsIcon icon={RefreshIcon} size={13} />
				</Button>
			</div>

			{!selectedFile && (page > 1 || (pages ?? 1) > 1) && (
				<div className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-2 py-1 text-xs">
					<Button
						size="sm"
						variant="ghost"
						className="px-1.5 max-md:min-h-11"
						disabled={page === 1}
						onClick={() => files?.go({ folder: dirPath, page: page - 1 })}
					>
						{t("Previous page")}
					</Button>
					<span role="status" className="text-muted-foreground">
						{t("Page {page}", { page })}
						{pages && ` / ${pages}`}
					</span>
					<Button
						size="sm"
						variant="ghost"
						className="px-1.5 max-md:min-h-11"
						disabled={!pages || page >= pages}
						onClick={() => files?.go({ folder: dirPath, page: page + 1 })}
					>
						{t("Next page")}
					</Button>
				</div>
			)}
			{selectedFile ? (
				<div className="flex min-h-0 flex-1 flex-col">
					<div className="flex items-center justify-between gap-2 border-b border-border bg-secondary/35 px-3 py-1.5 text-xs max-md:text-sm">
						<div className="me-auto flex min-w-0 items-center gap-2">
							<button
								className="inline-flex items-center max-md:min-h-11 gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
								onClick={() => files?.go({ folder: dirPath, page })}
								type="button"
							>
								<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:-scale-x-100" size={13} />
								<span>{t("Back")}</span>
							</button>
							<span title={selectedFile} className="truncate font-mono text-foreground">
								{selectedFile.split("/").at(-1)}
							</span>
						</div>
						<FileEditor
							onSaved={saved}
							key={JSON.stringify([agentId, channelId, selectedFile])}
							agentId={agentId}
							channelId={channelId}
							path={selectedFile}
							content={previewQuery.data?.content ?? ""}
							machine={previewQuery.data?.machine}
							version={previewQuery.isError ? undefined : previewQuery.data?.version}
						/>
						{previewQuery.data?.content && (
							<CopyButton
								key={`copy:${selectedFile}`}
								compact
								label={t("Copy file contents")}
								text={previewQuery.data.content}
							/>
						)}
					</div>
					<section
						data-quote-source={selectedFile}
						aria-label={t("File contents")}
						className="min-h-0 flex-1 overflow-auto p-3"
					>
						{previewQuery.isLoading ? (
							<div className="text-xs text-muted-foreground">{t("Loading file…")}</div>
						) : previewQuery.isError ? (
							<div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
								{previewQuery.error instanceof Error
									? previewQuery.error.message
									: t("Could not preview file.")}
							</div>
						) : previewQuery.data?.isBinary ? (
							<div className="rounded-lg border border-border bg-secondary/40 p-4 text-center text-xs text-muted-foreground">
								{t("Binary file (")}
								{formatBytes(previewQuery.data.sizeBytes)})
							</div>
						) : (
							<>
								{previewQuery.data?.truncated && (
									<div className="mb-2 text-[11px] text-muted-foreground">
										{t("Showing first 256 KB of file.")}
									</div>
								)}
								{previewQuery.data && (
									<WorkspaceView
										slot="FilePreview"
										value={{
											channelId,
											path: selectedFile,
											content: previewQuery.data.content ?? "",
											truncated: previewQuery.data.truncated,
										}}
									>
										<Suspense fallback={<pre className="font-mono text-xs">{previewQuery.data.content}</pre>}>
											<FilePreview
												path={selectedFile}
												content={previewQuery.data.content ?? ""}
												truncated={previewQuery.data.truncated}
											/>
										</Suspense>
									</WorkspaceView>
								)}
							</>
						)}
					</section>
				</div>
			) : (
				<div key={JSON.stringify([dirPath, page])} className="min-h-0 flex-1 overflow-y-auto p-2 space-y-0.5">
					{filesQuery.isLoading ? (
						<div className="p-4 text-xs text-muted-foreground">{t("Loading workspace…")}</div>
					) : filesQuery.isError ? (
						<div className="m-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
							{filesQuery.error instanceof Error
								? filesQuery.error.message
								: t("Could not load workspace files.")}
						</div>
					) : (filesQuery.data?.entries.length ?? 0) === 0 ? (
						<div className="flex h-full flex-col items-center justify-center p-6 text-center">
							<HugeiconsIcon className="mb-2 text-muted-foreground" icon={Folder01Icon} size={20} />
							<p className="text-xs font-medium text-foreground">{t("Workspace folder is empty")}</p>
							<p className="mt-1 text-[11px] text-muted-foreground">
								{t("Files created by this agent or via its Terminal will appear here.")}
							</p>
						</div>
					) : (
						filesQuery.data?.entries.map((entry) => (
							<button
								className="flex w-full max-md:min-h-11 max-md:text-sm items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs hover:bg-accent transition-colors cursor-pointer"
								key={entry.path}
								onClick={() => {
									if (entry.kind === "directory") {
										files?.go({ folder: entry.path });
									} else {
										files?.go({ folder: dirPath, page, file: entry.path });
									}
								}}
								type="button"
							>
								<span className="flex min-w-0 items-center gap-2">
									<HugeiconsIcon
										className={
											entry.kind === "directory"
												? "text-in-progress shrink-0"
												: "text-muted-foreground shrink-0"
										}
										icon={entry.kind === "directory" ? Folder01Icon : File02Icon}
										size={14}
									/>
									<span className="truncate text-foreground">{entry.name}</span>
								</span>
								{entry.kind === "file" && (
									<span className="shrink-0 font-mono text-[10px] text-muted-foreground">
										{formatBytes(entry.sizeBytes)}
									</span>
								)}
							</button>
						))
					)}
				</div>
			)}
		</div>
	);
}
