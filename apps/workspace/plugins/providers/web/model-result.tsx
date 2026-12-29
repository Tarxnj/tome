import { useLanguage, useLabels } from "@/lib/language";
import { type TranscriptToolCall, SharedFileSchema, trySchema } from "@tome/shared";
import { useState } from "react";
import { Type, type Static } from "typebox";
import { Modal } from "@/components/ui/primitives";
import { formatBytes, formatCost } from "@/lib/display-format";
import { FileDownload } from "../../attachments/web/file-download";

const images = Type.Array(SharedFileSchema, { minItems: 1, maxItems: 8 });
const decisions = Type.Array(
	Type.Object({
		name: Type.String(),
		value: Type.String(),
		scale: Type.Optional(Type.String()),
		confidence: Type.Number({ minimum: 0, maximum: 1 }),
	}),
	{ minItems: 1, maxItems: 12 },
);
const specialist = Type.Object({
	provider: Type.String(),
	model: Type.String(),
	usage: Type.Optional(
		Type.Object({
			cost: Type.Object({ total: Type.Number({ minimum: 0 }), totalFromProvider: Type.Boolean() }),
		}),
	),
});

function ImageTile({ file }: { file: Static<typeof SharedFileSchema> }) {
	const t = useLabels();
	const [open, setOpen] = useState(false);
	const url = `/api/attachments/${encodeURIComponent(file.id)}`;
	const download = <FileDownload url={url} filename={file.filename} inList />;
	return (
		<figure className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
			<button
				type="button"
				aria-label={t("View {name}", { name: file.filename })}
				className="block w-full cursor-zoom-in bg-background focus-visible:outline-offset-[-3px]"
				onClick={() => setOpen(true)}
			>
				<img
					src={url}
					loading="lazy"
					alt={file.filename}
					className="mx-auto max-h-[min(44dvh,24rem)] max-w-full object-contain"
				/>
			</button>
			<figcaption className="flex items-center gap-2 p-2 ps-3 text-xs">
				<span className="min-w-0 flex-1 truncate">{file.filename}</span>
				<span className="text-muted-foreground tabular-nums">{formatBytes(file.sizeBytes)}</span>
				{download}
			</figcaption>
			<Modal open={open} onOpenChange={setOpen} title={file.filename} maxWidth="max-w-4xl">
				<img src={url} alt={file.filename} className="mx-auto max-h-[56dvh] max-w-full rounded-lg object-contain" />
				<div className="mt-4 flex justify-end">{download}</div>
			</Modal>
		</figure>
	);
}

export default function ModelResult({ tool }: { tool: TranscriptToolCall }) {
	const { t, locale } = useLanguage();

	const { details } = tool;
	const source = trySchema(specialist, details?.specialist).data;
	const cost = source?.usage?.cost;
	const model = source ? `${source.provider}/${source.model}` : "";
	const generated = tool.name === "generate_image" && trySchema(images, details?.images).data;
	const answers = tool.name === "classify" && trySchema(decisions, details?.decisions).data;
	if (!generated && !answers) return null;
	return (
		<fieldset
			aria-label={generated ? t("Generated images") : t("Classification results")}
			className="min-w-0 space-y-1.5"
		>
			{generated && (
				<div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(17rem,100%),1fr))]">
					{generated.map((file) => (
						<ImageTile key={file.id} file={file} />
					))}
				</div>
			)}
			{answers && (
				<div className="rounded-xl border border-border bg-card px-3">
					<table className="w-full table-fixed text-start text-sm wrap-anywhere">
						<thead className="text-xs text-muted-foreground">
							<tr>
								<th scope="col" className="w-[35%] py-2 font-normal">
									{t("Question")}
								</th>
								<th scope="col" className="font-normal">
									{t("Result")}
								</th>
								<th scope="col" className="w-18 text-end font-normal">
									{t("Confidence")}
								</th>
							</tr>
						</thead>
						<tbody>
							{answers.map(({ name, value, confidence, scale }) => (
								<tr key={name} className="border-t border-border">
									<th scope="row" className="py-2.5 pe-2 font-normal text-muted-foreground">
										{name}
									</th>
									<td className="pe-1">
										<span className="font-medium">{value}</span>
										{scale && (
											<span className="ms-1.5 text-xs text-muted-foreground tabular-nums">{scale}</span>
										)}
									</td>
									<td className="text-end text-xs text-muted-foreground tabular-nums">
										{Math.round(confidence * 100)}%
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{model && (
				<div className="flex items-baseline justify-between gap-3 text-xs tabular-nums text-muted-foreground">
					<span className="min-w-0 wrap-anywhere">{model}</span>
					{cost && (cost.total > 0 || cost.totalFromProvider) && (
						<span className="shrink-0">
							{cost.totalFromProvider ? t("Reported cost") : t("Estimated cost")} ·{" "}
							{formatCost(cost.total, locale)}
						</span>
					)}
				</div>
			)}
		</fieldset>
	);
}
