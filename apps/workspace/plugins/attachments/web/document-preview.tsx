import { ArrowRight01Icon, File02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { formatBytes } from "@/lib/display-format";
import { fetchDownload } from "@/lib/downloads";
import { FileDownload } from "./file-download";
import { useLabels } from "@/lib/language";
import { parseUiExtensionFile, canPreviewText, inlineImage, playbackType, type AttachmentSummary } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { createContext, lazy, memo, Suspense, useContext, useEffect, useState } from "react";
import { useUiExtensions } from "../../extension-manager/web/ui-extensions";
import { api } from "@/lib/workspace-api";
import { Button, Modal } from "@/components/ui/primitives";

const WidgetPreview = lazy(() => import("./widget-preview"));
const Markdown = lazy(() => import("../../chat/web/message-markdown"));
const FilePreview = lazy(() => import("./file-preview"));
export type PreviewFile = { id: string; filename: string; mimeType?: string };
export const WidgetToolsEnabled = createContext(false);
export const OpenDocument = createContext<((file: PreviewFile) => void) | null>(null);

type Attachment = Pick<AttachmentSummary, "id" | "filename" | "sizeBytes" | "mimeType">;

function filePath(file: PreviewFile) {
	return `/api/attachments/${encodeURIComponent(file.id)}`;
}

type PreviewProps = { file: Attachment; display?: "upload" | "artifact" };
export function DocumentPreview({ file, display }: PreviewProps) {
	const t = useLabels();
	const openPane = useContext(OpenDocument);
	const [open, setOpen] = useState(false);
	const label = t("Preview {file}", { file: file.filename });
	const show = () => (openPane ? openPane(file) : setOpen(true));
	const upload = display === "upload";
	const image = inlineImage(file.mimeType);
	if (
		!display &&
		!image &&
		!playbackType(file.filename, file.mimeType) &&
		!canPreviewText(file.filename) &&
		!/\.pdf$/i.test(file.filename)
	)
		return null;
	return (
		<>
			{display ? (
				<button
					type="button"
					aria-label={label}
					onClick={show}
					className={
						upload && image
							? "min-w-0 max-w-full cursor-zoom-in"
							: "flex max-w-full min-w-0 items-center rounded-xl border border-border bg-card text-start hover:border-ring/50 " +
								(upload ? "gap-1.5 px-2.5 py-1.5 text-xs" : "w-full gap-3 p-3 sm:max-w-sm")
					}
				>
					{image ? (
						<img
							alt={file.filename}
							src={filePath(file)}
							loading="lazy"
							className={
								upload
									? "max-h-48 max-w-full rounded-xl border border-border object-contain"
									: "size-11 shrink-0 rounded-lg border border-border object-cover"
							}
						/>
					) : (
						<span
							className={
								upload
									? "shrink-0"
									: "grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground"
							}
						>
							<HugeiconsIcon icon={File02Icon} size={upload ? 14 : 18} />
						</span>
					)}
					{!(upload && image) && (
						<span className="min-w-0 flex-1">
							<span
								title={file.filename}
								className={upload ? "block truncate" : "block truncate text-sm font-medium"}
							>
								{file.filename}
							</span>
							{!upload && (
								<span className="block text-xs text-muted-foreground">{formatBytes(file.sizeBytes)}</span>
							)}
						</span>
					)}
					{!upload && (
						<HugeiconsIcon className="shrink-0 text-muted-foreground" icon={ArrowRight01Icon} size={16} />
					)}
				</button>
			) : (
				<Button size="sm" variant="ghost" onClick={show} aria-label={label}>
					{t("Preview")}
				</Button>
			)}
			{open && <DocumentContent key={file.id} file={file} onOpenChange={setOpen} />}
		</>
	);
}

function InstallView({ html }: { html: string }) {
	const t = useLabels();

	const { entries, error, install } = useUiExtensions();
	const [confirm, setConfirm] = useState(false);
	let extension: ReturnType<typeof parseUiExtensionFile>;
	try {
		extension = parseUiExtensionFile(html);
	} catch {
		return null;
	}
	if (entries.some((entry) => entry.source === "device" && entry.id === extension.id))
		return (
			<p role="status" className="text-sm">
				{t("A plugin with this ID is already installed. Manage it in Settings → Plugins.")}
			</p>
		);
	return (
		<div className="rounded-xl border border-border p-3 space-y-2">
			<div className="font-medium">{extension.name}</div>
			<p className="text-sm text-muted-foreground">
				{t("Device plugin ·")} {extension.views.join(", ")}
			</p>
			{!confirm ? (
				<Button size="sm" variant="outline" onClick={() => setConfirm(true)}>
					{t("Review installation")}
				</Button>
			) : (
				<>
					<p className="text-sm">
						{t(
							"Install only files you trust. Scripts run in a sandbox after installation and can save data on this device. Check Source before continuing.",
						)}
					</p>
					<div className="flex flex-wrap gap-2">
						<Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
							{t("Cancel")}
						</Button>
						<Button size="sm" onClick={() => void install(html)}>
							{t("Install on this device")}
						</Button>
					</div>
					{error && <p role="alert">{error}</p>}
				</>
			)}
		</div>
	);
}

export const HtmlPreview = memo(function HtmlPreview({
	html,
	filename,
	interactive = false,
}: {
	html: string;
	filename: string;
	interactive?: boolean;
}) {
	const t = useLabels();
	const policy = document.createElement("meta");
	policy.httpEquiv = "Content-Security-Policy";
	policy.content =
		"default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'" +
		(interactive ? "; script-src 'unsafe-inline'" : "");
	const page = new DOMParser().parseFromString(`<!doctype html>${policy.outerHTML}${html}`, "text/html");
	for (const element of page.querySelectorAll(
		interactive ? "meta,base,link,iframe,object,embed" : "meta,base,link,script,iframe,object,embed",
	))
		element.remove();
	for (const link of page.querySelectorAll("a,area")) {
		link.removeAttribute("href");
		link.removeAttribute("xlink:href");
	}

	for (const image of page.querySelectorAll("img[src]")) {
		if (!/^data:/i.test(image.getAttribute("src")?.trimStart() ?? "")) image.removeAttribute("src");
	}
	const defaults = page.createElement("style");
	defaults.textContent = "body{overflow-wrap:anywhere}img{max-width:100%}";
	page.head.prepend(policy, defaults);
	return (
		<iframe
			title={t("Preview {file}", { file: filename })}
			sandbox={interactive ? "allow-scripts" : ""}
			referrerPolicy="no-referrer"
			srcDoc={`<!doctype html>${page.documentElement.outerHTML}`}
			className="h-[60dvh] w-full rounded-lg border border-border bg-white"
		/>
	);
});

export function PdfPreview({ file, path }: { file: PreviewFile; path?: string }) {
	const t = useLabels();

	const [url, setUrl] = useState("");
	const [error, setError] = useState("");
	useEffect(() => {
		if (!navigator.pdfViewerEnabled) return;
		const controller = new AbortController();
		let objectUrl: string | undefined;
		api.previewPdf(file.id, controller.signal, path)
			.then((blob) => {
				if (controller.signal.aborted) return;
				objectUrl = URL.createObjectURL(blob);
				setUrl(objectUrl);
			})
			.catch((reason: unknown) => {
				if (!controller.signal.aborted)
					setError(reason instanceof Error ? reason.message : "PDF preview unavailable.");
			});
		return () => {
			controller.abort();
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	}, [file.id, path]);
	if (!navigator.pdfViewerEnabled || error)
		return (
			<p role="status">
				{error || t("This browser has no PDF viewer.")} {t("Download the file to open it on your device.")}
			</p>
		);
	return url ? (
		<iframe
			title={t("Preview {file}", { file: file.filename })}
			src={url}
			referrerPolicy="no-referrer"
			className="h-[65dvh] w-full rounded-lg border border-border"
		/>
	) : (
		<p role="status">{t("Opening PDF…")}</p>
	);
}

export function DocumentContent({
	file: original,
	onOpenChange,
}: {
	file: PreviewFile;
	onOpenChange?: (open: boolean) => void;
}) {
	const [file, select] = useState(original);
	const type = playbackType(file.filename, file.mimeType);
	const path = filePath(file);
	const media = useQuery({
		queryKey: ["attachment-media", file.id],
		queryFn: async ({ signal }) => {
			const blob = await (await fetchDownload(path, signal)).blob();
			return blob.slice(0, blob.size, type);
		},
		enabled: !!type,
		gcTime: 0,
		staleTime: Infinity,
		retry: false,
	});
	const content = (
		<>
			<div className="mb-3 flex min-w-0 shrink-0 items-center gap-3">
				{!onOpenChange && (
					<h2 title={file.filename} className="min-w-0 flex-1 truncate text-sm font-semibold">
						{file.filename}
					</h2>
				)}
				<FileDownload
					key={file.id}
					url={path}
					filename={file.filename}
					inList
					{...(media.data && { loaded: media.data })}
				/>
			</div>
			{type ? (
				<MediaPlayer key={file.id} filename={file.filename} source={media.data} failed={media.isError} />
			) : file.mimeType && inlineImage(file.mimeType) ? (
				<img
					src={path}
					alt={file.filename}
					className="mx-auto max-h-[65dvh] max-w-full rounded-xl object-contain"
				/>
			) : (
				<FileContent key={file.id} file={file} select={select} />
			)}
		</>
	);
	return onOpenChange ? (
		<Modal open title={file.filename} onOpenChange={onOpenChange}>
			{content}
		</Modal>
	) : (
		content
	);
}

function MediaPlayer({ filename, source, failed }: { filename: string; source: Blob | undefined; failed: boolean }) {
	const t = useLabels();
	const [url, setUrl] = useState("");
	const [unsupported, setUnsupported] = useState(false);
	useEffect(() => {
		if (!source) return;
		const object = URL.createObjectURL(source);
		setUrl(object);
		return () => URL.revokeObjectURL(object);
	}, [source]);
	if (failed || unsupported)
		return (
			<p role="status">
				{t("Could not preview file.")} {t("Download the file to open it on your device.")}
			</p>
		);
	if (!url) return <p role="status">{t("Loading file…")}</p>;
	const player = { src: url, "aria-label": filename, controls: true, onError: () => setUnsupported(true) };
	return source?.type.startsWith("video/") ? (
		<video {...player} playsInline className="mx-auto max-h-[65dvh] w-full rounded-xl bg-black object-contain" />
	) : (
		<audio {...player} className="w-full" />
	);
}

function FileContent({ file, select }: { file: PreviewFile; select: (file: PreviewFile) => void }) {
	const t = useLabels();

	const pdf = /\.pdf$/i.test(file.filename);
	const text = canPreviewText(file.filename);
	const markdown = /\.md$/i.test(file.filename);
	const html = /\.html?$/i.test(file.filename);
	const [source, setSource] = useState(false);
	const [running, setRunning] = useState(false);
	const preview = useQuery({
		queryKey: ["document-preview", file.id],
		enabled: text,
		queryFn: () => api.previewDocument(file.id),
		retry: false,
	});
	if (pdf) return <PdfPreview key={file.id} file={file} />;
	if (!text) return <p role="status">{t("Download the file to open it on your device.")}</p>;
	if (preview.isPending) return <p role="status">{t("Reading document…")}</p>;
	if (preview.error) return <p role="alert">{preview.error.message}</p>;
	const content = (
		<div className="space-y-3">
			{html && preview.data?.text && <InstallView key={file.id} html={preview.data.text} />}
			{(markdown || html) && (
				<div className="flex gap-1 rounded-lg bg-muted p-1 w-fit">
					{[html ? t("Preview") : t("Read"), t("Source")].map((name, i) => (
						<button
							key={name}
							type="button"
							aria-pressed={source === (i === 1)}
							className="cursor-pointer rounded-md px-3 py-1 text-sm font-medium text-muted-foreground aria-pressed:bg-background aria-pressed:shadow-xs aria-pressed:text-foreground"
							onClick={() => setSource(i === 1)}
						>
							{name}
						</button>
					))}
				</div>
			)}
			<div className="max-h-[68dvh] overflow-auto rounded-xl border border-border bg-card p-4">
				<Suspense fallback="Reading file…">
					{html && !source ? (
						<HtmlPreview filename={file.filename} html={preview.data?.text ?? ""} />
					) : markdown && !source ? (
						<Markdown document content={preview.data?.text ?? ""} />
					) : (
						<FilePreview path={file.filename} content={preview.data?.text ?? ""} truncated={false} />
					)}
				</Suspense>
			</div>
		</div>
	);
	if (!preview.data?.widget) return content;
	return (
		<section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3" aria-label={t("Widget history")}>
			<Suspense fallback={<p role="status">{t("Loading…")}</p>}>
				<WidgetPreview
					file={file}
					html={preview.data.text}
					select={select}
					open={running}
					onOpenChange={setRunning}
				/>
			</Suspense>
			{!running && content}
		</section>
	);
}
