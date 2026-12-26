import { useLanguage } from "@/lib/language";
import { channelPath } from "../../../web/src/lib/workspace-routes";
import { Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DocumentPreview } from "./document-preview";
import { Button, Input, PageEmpty, PageRows } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { FileDownload } from "./file-download";
import { formatBytes, formatRelativeTime } from "@/lib/display-format";

export function FilesPage({ onNavigate }: { onNavigate: (path: string) => void }) {
	const language = useLanguage();
	const { t } = language;

	const [origin, setOrigin] = useState("");
	const [search, setSearch] = useState("");
	const files = useQuery({
		queryKey: ["chat-files", search.trim(), origin],
		queryFn: () => api.chatFiles(search.trim(), origin),
		staleTime: 0,
	});
	return (
		<div className="flex-1 overflow-y-auto">
			<div className="mx-auto max-w-3xl space-y-5 px-5 py-7 sm:p-10">
				<div className="space-y-1">
					<h1 className="text-2xl font-semibold tracking-tight">{t("Chat files")}</h1>
					<p className="text-sm text-muted-foreground">
						{origin === "artifact"
							? t("Files the agent shared in chat.")
							: origin === "upload"
								? t("Files you sent to the agent.")
								: t("Find files from any conversation.")}
					</p>
				</div>
				<fieldset className="inline-flex rounded-lg bg-muted/80 p-1 gap-1" aria-label={t("File origin")}>
					{(
						[
							["", t("All files")],
							["artifact", t("Artifacts")],
							["upload", t("Uploads")],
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
					aria-label={t("Search files")}
					placeholder={t("Search by file or chat name")}
					value={search}
					onChange={(event) => setSearch(event.target.value)}
				/>
				{files.error && (
					<p role="alert" className="text-sm text-destructive">
						{files.error.message}
					</p>
				)}
				{files.isPending && (
					<p role="status" className="text-sm text-muted-foreground">
						{t("Loading files…")}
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
											{file.filename.match(/\.([A-Za-z0-9]{1,5})$/)?.[1] ?? t("File")}
										</span>
										<div className="min-w-0 flex-1 basis-36">
											<h2 className="break-all text-sm font-semibold">{file.filename}</h2>
											<p className="truncate text-xs text-muted-foreground" title={file.chatTitle}>
												{file.chatTitle}
											</p>
											<p className="text-xs text-muted-foreground">
												{formatBytes(file.sizeBytes)} · {formatRelativeTime(file.createdAt, language)}
											</p>
										</div>
										<div className="flex flex-wrap gap-1">
											<Button size="sm" variant="ghost" onClick={openChat}>
												{t("Open chat")}
											</Button>
											<DocumentPreview file={file} />
											<FileDownload inList filename={file.filename} url={file.url} />
										</div>
									</article>
								);
							})}
						</PageRows>
					) : (
						<PageEmpty
							icon={<HugeiconsIcon icon={Folder01Icon} size={24} />}
							title={search.trim() ? t("No matching files") : t("No chat files yet")}
							description={
								search.trim()
									? t("Try another file or chat name.")
									: t("Attach a file in chat or ask an agent to share one.")
							}
						/>
					))}
				{files.data?.length === 100 && (
					<p className="text-xs text-muted-foreground">
						{t("Showing the latest 100 results. Refine your search to find older files.")}
					</p>
				)}
			</div>
		</div>
	);
}
