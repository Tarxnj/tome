import { ArrowLeft01Icon, File02Icon, Folder01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { fileToBase64 } from "../../attachments/web/file-base64";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { FileEditor } from "./file-editor";
import { api } from "@/lib/workspace-api";
import { formatBytes } from "@/lib/display-format";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/primitives";

const FilePreview = lazy(() => import("../../attachments/web/file-preview"));

export function WorkspaceFilesPane({ agentId, channelId }: { agentId: string; channelId: string }) {
	const [dirPath, setDirPath] = useState(".");
	const [selectedFile, setSelectedFile] = useState<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Switching chats resets the selected path.
	useEffect(() => {
		setDirPath(".");
		setSelectedFile(null);
	}, [agentId, channelId]);

	const filesQuery = useQuery({
		queryKey: ["workspace-files", agentId, channelId, dirPath],
		queryFn: () => api.listWorkspaceFiles(agentId, dirPath, channelId),
	});

	const previewQuery = useQuery({
		queryKey: ["workspace-file", agentId, channelId, selectedFile],
		queryFn: selectedFile === null ? skipToken : () => api.readWorkspaceFile(agentId, selectedFile, channelId),
	});

	const picker = useRef<HTMLInputElement>(null);
	const machine = filesQuery.data?.machine;
	const transfer = useMutation({
		mutationFn: async (file?: File) => {
			if (!machine) return;
			if (file) {
				if (file.size > 8 * 1024 * 1024) throw new Error("Choose a file up to 8 MiB.");
				const path = [filesQuery.data?.path, file.name].filter(Boolean).join("/");
				await api.transferWorkspaceFile(agentId, channelId, machine, path, await fileToBase64(file));
				await filesQuery.refetch();
			} else if (selectedFile) {
				await api.transferWorkspaceFile(agentId, channelId, machine, selectedFile);
			}
		},
	});
	const crumbs = dirPath && dirPath !== "." ? dirPath.split("/").filter(Boolean) : [];

	return (
		<div className="flex h-full flex-col">
			<div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-xs">
				<div className="flex min-w-0 items-center gap-1 overflow-x-auto text-muted-foreground">
					<button
						className="shrink-0 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground cursor-pointer font-medium"
						onClick={() => {
							setDirPath(".");
							setSelectedFile(null);
						}}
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
									className="rounded px-1 py-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
									onClick={() => {
										setDirPath(target);
										setSelectedFile(null);
									}}
									type="button"
								>
									{seg}
								</button>
							</span>
						);
					})}
				</div>
				{machine && (
					<>
						<input
							type="file"
							ref={picker}
							hidden
							onChange={(event) => {
								const file = event.currentTarget.files?.[0];
								if (file) transfer.mutate(file);
								event.currentTarget.value = "";
							}}
						/>
						<Button
							className="ml-auto"
							size="sm"
							variant="ghost"
							disabled={transfer.isPending}
							title={`${machine} · Up to 8 MiB`}
							onClick={() => (selectedFile ? transfer.mutate(undefined) : picker.current?.click())}
						>
							{transfer.isPending ? "Transferring…" : selectedFile ? "Download" : "Upload"}
						</Button>
					</>
				)}
				<Button
					aria-label={selectedFile ? "Refresh file preview" : "Refresh workspace files"}
					onClick={() => void (selectedFile ? previewQuery.refetch() : filesQuery.refetch())}
					size="sm"
					variant="ghost"
				>
					<HugeiconsIcon icon={RefreshIcon} size={13} />
				</Button>
			</div>

			{transfer.error && (
				<button
					type="button"
					onClick={() => transfer.reset()}
					className="p-2 text-xs text-destructive"
					title="Dismiss"
				>
					{transfer.error.message} ×
				</button>
			)}
			{selectedFile ? (
				<div className="flex min-h-0 flex-1 flex-col">
					<div className="flex items-center justify-between gap-2 border-b border-border bg-secondary/35 px-3 py-1.5 text-xs">
						<div className="flex min-w-0 items-center gap-2">
							<button
								className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
								onClick={() => setSelectedFile(null)}
								type="button"
							>
								<HugeiconsIcon icon={ArrowLeft01Icon} size={13} />
								<span>Back</span>
							</button>
							<span className="truncate font-mono text-foreground">{selectedFile}</span>
						</div>
						{previewQuery.data?.version && (
							<FileEditor
								key={selectedFile}
								agentId={agentId}
								channelId={channelId}
								path={selectedFile}
								content={previewQuery.data.content ?? ""}
								version={previewQuery.data.version}
							/>
						)}
						{previewQuery.data?.content && (
							<CopyButton key={selectedFile} label="Copy file contents" text={previewQuery.data.content} />
						)}
					</div>
					<section aria-label="File contents" className="min-h-0 flex-1 overflow-auto p-3">
						{previewQuery.isLoading ? (
							<div className="text-xs text-muted-foreground">Loading file…</div>
						) : previewQuery.isError ? (
							<div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
								{previewQuery.error instanceof Error ? previewQuery.error.message : "Could not preview file."}
							</div>
						) : previewQuery.data?.isBinary ? (
							<div className="rounded-lg border border-border bg-secondary/40 p-4 text-center text-xs text-muted-foreground">
								Binary file ({formatBytes(previewQuery.data.sizeBytes)})
							</div>
						) : (
							<>
								{previewQuery.data?.truncated && (
									<div className="mb-2 text-[11px] text-muted-foreground">Showing first 256 KB of file.</div>
								)}
								{previewQuery.data && (
									<Suspense fallback={<pre className="font-mono text-xs">{previewQuery.data.content}</pre>}>
										<FilePreview
											path={selectedFile}
											content={previewQuery.data.content ?? ""}
											truncated={previewQuery.data.truncated}
										/>
									</Suspense>
								)}
							</>
						)}
					</section>
				</div>
			) : (
				<div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-0.5">
					{filesQuery.isLoading ? (
						<div className="p-4 text-xs text-muted-foreground">Loading workspace…</div>
					) : filesQuery.isError ? (
						<div className="m-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
							{filesQuery.error instanceof Error ? filesQuery.error.message : "Could not load workspace files."}
						</div>
					) : (filesQuery.data?.entries.length ?? 0) === 0 ? (
						<div className="flex h-full flex-col items-center justify-center p-6 text-center">
							<HugeiconsIcon className="mb-2 text-muted-foreground" icon={Folder01Icon} size={20} />
							<p className="text-xs font-medium text-foreground">Workspace folder is empty</p>
							<p className="mt-1 text-[11px] text-muted-foreground">
								Files created by this agent or via its Terminal will appear here.
							</p>
						</div>
					) : (
						filesQuery.data?.entries.map((entry) => (
							<button
								className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-accent transition-colors cursor-pointer"
								key={entry.path}
								onClick={() => {
									if (entry.kind === "directory") {
										setDirPath(entry.path);
									} else {
										setSelectedFile(entry.path);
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
