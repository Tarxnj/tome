import { useLabels } from "@/lib/language";
import { Type } from "typebox";
import { useState, type ReactNode } from "react";
import { ArrowDown01Icon, PlayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import type { PreviewDraft } from "@tome/shared";
import { requestData } from "@/lib/http-client";
import { FileDownload } from "../../attachments/web/file-download";
import { Button } from "@/components/ui/primitives";
import { HtmlPreview, PdfPreview } from "../../attachments/web/document-preview";

export default function LivePreview({
	draft,
	channelId,
	onChange,
	busy,
	run,
	options,
}: {
	run?: { open: () => void; pending: boolean; expanded: boolean; toggle: () => void };
	options?: ReactNode;
	draft: PreviewDraft;
	channelId: string;
	onChange: () => void;
	busy: boolean;
}) {
	const t = useLabels();

	const [interactive, setInteractive] = useState("");
	const shared = draft.attachmentId ? `/api/attachments/${encodeURIComponent(draft.attachmentId)}` : null;
	const path = shared ?? `/api/channels/${encodeURIComponent(channelId)}/preview/${draft.revision}`;
	const pdf = /\.pdf$/i.test(draft.filename);
	const { data, isPending, isError, isPlaceholderData } = useQuery({
		queryKey: ["render", path],
		queryFn: ({ signal }) =>
			requestData(Type.Object({ text: Type.String() }), shared ? `${path}/preview` : path, { signal }),
		enabled: !pdf,
		retry: 1,
		retryDelay: 350,
		staleTime: Infinity,
		gcTime: 0,
		placeholderData: (previous) => previous,
	});
	const running = interactive === path;
	return (
		<section className="flex min-h-0 flex-1 flex-col" aria-label={t("Live preview")}>
			<div className="flex shrink-0 flex-wrap items-center gap-1 px-2 py-2 pl-3">
				<div className="min-w-20 flex-1">
					<h2 className="text-sm font-medium" title={draft.filename}>
						{run ? (
							<button
								type="button"
								className="flex min-h-6 max-w-full items-center gap-1 cursor-pointer hover:underline"
								aria-label={t("Choose preview source, {filename}", { filename: draft.filename })}
								aria-expanded={run.expanded}
								onClick={run.toggle}
							>
								<span className="truncate">{draft.filename}</span>
								<HugeiconsIcon icon={ArrowDown01Icon} size={15} className="shrink-0" />
							</button>
						) : (
							<span className="block truncate">{draft.filename}</span>
						)}
					</h2>
					<div className="flex items-center gap-1.5 text-[11px] text-muted-foreground" role="status">
						<span
							className={busy ? "size-1.5 rounded-full bg-amber-400" : "size-1.5 rounded-full bg-emerald-500"}
						/>
						{isPlaceholderData
							? t("Refreshing…")
							: busy
								? t("Live preview")
								: shared
									? t("Shared in chat")
									: t("Latest draft")}
					</div>
				</div>
				{run && !run.expanded && (
					<Button
						size="sm"
						variant="secondary"
						aria-label={t("Run preview")}
						disabled={run.pending || isPending || isPlaceholderData}
						title={t("Run with local scripts and assets")}
						onClick={run.open}
					>
						<HugeiconsIcon icon={PlayIcon} size={13} />
						{run.pending ? t("Starting…") : t("Run")}
					</Button>
				)}
				<Button size="sm" variant="ghost" onClick={() => onChange()}>
					{t("Ask for changes")}
				</Button>
				<FileDownload key={path} url={shared ?? `${path}?download=1`} filename={draft.filename} />
			</div>
			{options}
			<div className="min-h-0 flex-1 overflow-auto bg-muted/30 p-3 has-[>iframe]:flex has-[>iframe]:flex-col [&>iframe]:min-h-44 [&>iframe]:flex-1">
				{pdf ? (
					<PdfPreview key={path} file={{ id: draft.revision, filename: draft.filename }} path={path} />
				) : isPending ? (
					<p role="status">{t("Opening preview…")}</p>
				) : isError ? (
					<p role="alert">{t("The file may still be saving. You can download it when ready.")}</p>
				) : (
					<>
						<HtmlPreview
							key={running ? path : "static"}
							html={data.text}
							filename={draft.filename}
							interactive={running}
						/>
						{shared && /<script[\s>]|\son[a-z]+\s*=/i.test(data.text) && (
							<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
								<span>{running ? t("Running this version in a sandbox.") : t("Only run code you trust.")}</span>
								<Button
									size="sm"
									variant="outline"
									disabled={isPlaceholderData}
									onClick={() => setInteractive(running ? "" : path)}
								>
									{running ? t("Stop interaction") : t("Run this copy")}
								</Button>
							</div>
						)}
					</>
				)}
			</div>
		</section>
	);
}
