import { Type } from "typebox";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PreviewDraft } from "@tome/shared";
import { requestData } from "@/lib/http-client";
import { downloadAuthenticatedFile } from "@/lib/downloads";
import { Button } from "@/components/ui/primitives";
import { HtmlPreview, PdfPreview } from "../../attachments/web/document-preview";

export default function LivePreview({
	draft,
	channelId,
	onChange,
	busy,
}: {
	draft: PreviewDraft;
	channelId: string;
	onChange: () => void;
	busy: boolean;
}) {
	const [interactive, setInteractive] = useState("");
	const [error, setError] = useState("");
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
		<section className="flex min-h-0 flex-1 flex-col" aria-label="Live preview">
			<div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-3">
				<div className="min-w-22 flex-1">
					<h2 className="truncate text-sm font-semibold" title={draft.filename}>
						{draft.filename}
					</h2>
					<div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground" role="status">
						<span
							className={busy ? "size-1.5 rounded-full bg-amber-400" : "size-1.5 rounded-full bg-emerald-500"}
						/>
						{isPlaceholderData
							? "Refreshing…"
							: busy
								? "Live preview"
								: shared
									? "Shared in chat"
									: "Latest draft"}
					</div>
				</div>
				<Button size="sm" variant="outline" onClick={() => onChange()}>
					Ask for changes
				</Button>
				<Button
					size="sm"
					onClick={() => {
						setError("");
						void downloadAuthenticatedFile(shared ?? `${path}?download=1`, draft.filename).catch(() =>
							setError("This file changed. Download its latest version."),
						);
					}}
				>
					Download
				</Button>
			</div>
			{error && (
				<p role="alert" className="px-4 py-2 text-xs">
					{error}
				</p>
			)}
			<div className="min-h-0 flex-1 overflow-auto bg-muted/30 p-3 has-[>iframe]:flex has-[>iframe]:flex-col [&>iframe]:min-h-44 [&>iframe]:flex-1">
				{pdf ? (
					<PdfPreview key={path} file={{ id: draft.revision, filename: draft.filename }} path={path} />
				) : isPending ? (
					<p role="status">Opening preview…</p>
				) : isError ? (
					<p role="alert">The file may still be saving. You can download it when ready.</p>
				) : (
					<>
						<HtmlPreview
							key={path + String(running)}
							html={data.text}
							filename={draft.filename}
							interactive={running}
						/>
						{/<script[\s>]| on[a-z]+=/i.test(data.text) && (
							<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
								<span>{running ? "Running this version in a sandbox." : "Only run code you trust."}</span>
								<Button
									size="sm"
									variant="outline"
									disabled={isPlaceholderData}
									onClick={() => setInteractive(running ? "" : path)}
								>
									{running ? "Stop interaction" : "Run interactive preview"}
								</Button>
							</div>
						)}
					</>
				)}
			</div>
		</section>
	);
}
