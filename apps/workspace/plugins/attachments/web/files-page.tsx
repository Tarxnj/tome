import { channelPath } from "../../../web/src/lib/workspace-routes";
import { Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DocumentPreview } from "./document-preview";
import { Button, Input, PageEmpty, PageRows } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { downloadAuthenticatedFile } from "@/lib/downloads";
import { formatBytes, formatRelativeTime } from "@/lib/display-format";

export function FilesPage({ onNavigate }: { onNavigate: (path: string) => void }) {
	const [origin, setOrigin] = useState("");
	const [search, setSearch] = useState("");
	const [error, setError] = useState("");
	const files = useQuery({
		queryKey: ["chat-files", search.trim(), origin],
		queryFn: () => api.chatFiles(search.trim(), origin),
		staleTime: 0,
	});
	return (
		<div className="flex-1 overflow-y-auto">
			<div className="mx-auto max-w-3xl space-y-5 px-5 py-7 sm:p-10">
				<div className="space-y-1">
					<h1 className="text-2xl font-semibold tracking-tight">Chat files</h1>
					<p className="text-sm text-muted-foreground">
						{origin === "artifact"
							? "Files the agent shared in chat."
							: origin === "upload"
								? "Files you sent to the agent."
								: "Find files from any conversation."}
					</p>
				</div>
				<fieldset className="inline-flex rounded-lg bg-muted/80 p-1 gap-1" aria-label="File origin">
					{(
						[
							["", "All files"],
							["artifact", "Artifacts"],
							["upload", "Uploads"],
						] as const
					).map(([value, label]) => (
						<button
							type="button"
							key={value}
							aria-pressed={origin === value}
							className="cursor-pointer rounded-md px-3 py-1.5 text-sm text-muted-foreground aria-pressed:bg-background aria-pressed:shadow-xs aria-pressed:text-foreground"
							onClick={() => setOrigin(value)}
						>
							{label}
						</button>
					))}
				</fieldset>
				<Input
					type="search"
					aria-label="Search files"
					placeholder="Search by file or chat name"
					value={search}
					onChange={(event) => {
						setSearch(event.target.value);
						setError("");
					}}
				/>
				{(error || files.error) && (
					<p role="alert" className="text-sm text-destructive">
						{error || files.error?.message}
					</p>
				)}
				{files.isPending && (
					<p role="status" className="text-sm text-muted-foreground">
						Loading files…
					</p>
				)}
				{files.data &&
					(files.data.length ? (
						<PageRows>
							{files.data.map((file) => {
								const openChat = () => onNavigate(channelPath(file.channelId));
								return (
									<article key={file.id} className="flex flex-wrap items-center gap-3 p-4">
										<span className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-secondary px-1 text-xs font-medium uppercase">
											{file.filename.match(/\.([A-Za-z0-9]{1,5})$/)?.[1] ?? "File"}
										</span>
										<div className="min-w-0 flex-1 basis-36">
											<h2 className="break-all text-sm font-semibold">{file.filename}</h2>
											<p className="truncate text-xs text-muted-foreground" title={file.chatTitle}>
												{file.chatTitle}
											</p>
											<p className="text-xs text-muted-foreground">
												{formatBytes(file.sizeBytes)} · {formatRelativeTime(file.createdAt)}
											</p>
										</div>
										<div className="flex flex-wrap gap-1">
											<Button size="sm" variant="ghost" onClick={openChat}>
												Open chat
											</Button>
											<DocumentPreview file={file} />
											<Button
												size="sm"
												variant="outline"
												aria-label={`Download ${file.filename}`}
												onClick={async () => {
													setError("");
													try {
														await downloadAuthenticatedFile(file.url, file.filename);
													} catch (cause) {
														setError(cause instanceof Error ? cause.message : "Download failed.");
													}
												}}
											>
												Download
											</Button>
										</div>
									</article>
								);
							})}
						</PageRows>
					) : (
						<PageEmpty
							icon={<HugeiconsIcon icon={Folder01Icon} size={24} />}
							title={search.trim() ? "No matching files" : "No chat files yet"}
							description={
								search.trim()
									? "Try another file or chat name."
									: "Attach a file in chat or ask an agent to share one."
							}
						/>
					))}
				{files.data?.length === 100 && (
					<p className="text-xs text-muted-foreground">
						Showing the latest 100 results. Refine your search to find older files.
					</p>
				)}
			</div>
		</div>
	);
}
