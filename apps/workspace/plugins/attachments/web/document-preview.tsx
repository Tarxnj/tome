import { useLabels } from "@/lib/language";
import { parseUiExtensionFile, canPreviewText } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { createContext, lazy, memo, Suspense, useContext, useEffect, useState } from "react";
import { useUiExtensions } from "../../extension-manager/web/ui-extensions";
import { api } from "@/lib/workspace-api";
import { Button, Modal } from "@/components/ui/primitives";

const WidgetPreview = lazy(() => import("./widget-preview"));
const Markdown = lazy(() => import("../../chat/web/message-markdown"));
const FilePreview = lazy(() => import("./file-preview"));
export type PreviewFile = { id: string; filename: string };
export const WidgetToolsEnabled = createContext(false);
export const OpenDocument = createContext<((file: PreviewFile) => void) | null>(null);

export function DocumentPreview({ file }: { file: PreviewFile }) {
	const t = useLabels();

	const openPane = useContext(OpenDocument);
	const [open, setOpen] = useState(false);
	if (!canPreviewText(file.filename) && !/\.pdf$/i.test(file.filename)) return null;
	return (
		<>
			<Button
				size="sm"
				variant="ghost"
				onClick={() => (openPane ? openPane(file) : setOpen(true))}
				aria-label={t("Preview {file}", { file: file.filename })}
			>
				{t("Preview")}
			</Button>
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
	const content = <FileContent key={file.id} file={file} select={select} />;
	if (onOpenChange)
		return (
			<Modal open title={file.filename} onOpenChange={onOpenChange}>
				{content}
			</Modal>
		);
	return (
		<>
			<h2 className="mb-4 shrink-0 truncate text-sm font-semibold">{file.filename}</h2>
			{content}
		</>
	);
}

function FileContent({ file, select }: { file: PreviewFile; select: (file: PreviewFile) => void }) {
	const t = useLabels();

	const pdf = /\.pdf$/i.test(file.filename);
	const markdown = /\.md$/i.test(file.filename);
	const html = /\.html?$/i.test(file.filename);
	const [source, setSource] = useState(false);
	const [running, setRunning] = useState(false);
	const preview = useQuery({
		queryKey: ["document-preview", file.id],
		enabled: !pdf,
		queryFn: () => api.previewDocument(file.id),
		retry: false,
	});
	if (pdf) return <PdfPreview key={file.id} file={file} />;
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
