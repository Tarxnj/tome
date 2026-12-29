import { useLabels, useLanguage } from "@/lib/language";
import { RecordedInstructionsSchema } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { Button, Input } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { downloadBlob } from "@/lib/downloads";

function Size({ bytes, tokens }: { bytes: number; tokens: number }) {
	const { t, locale } = useLanguage();
	return (
		<span className="shrink-0 text-muted-foreground">
			{t("{bytes} bytes · ~{tokens} tokens", {
				bytes: bytes.toLocaleString(locale),
				tokens: tokens.toLocaleString(locale),
			})}
		</span>
	);
}

function SavedText({
	label,
	text,
	bytes,
	tokens,
	redacted,
	owner,
	schema = false,
	nested = false,
}: {
	label: string;
	text: string;
	bytes: number;
	tokens: number;
	redacted: boolean;
	owner: string;
	schema?: boolean;
	nested?: boolean;
}) {
	const t = useLabels();
	const [open, setOpen] = useState(false);
	const value = open && schema ? JSON.stringify(JSON.parse(text), null, 2) : text;
	return (
		<details className="border-t border-border py-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
			<summary className="cursor-pointer [overflow-wrap:anywhere]">
				<span className="font-medium">{label}</span>
				{nested && <span className="mx-2 text-muted-foreground">{t("Nested")}</span>}{" "}
				<Size bytes={bytes} tokens={tokens} />
			</summary>
			{open && (
				<div className="mt-2 space-y-2">
					{owner && <p className="text-muted-foreground">{t("Extension: {name}", { name: owner })}</p>}
					{redacted && (
						<p className="text-warning">{t("Credentials redacted. Sizes describe the original text.")}</p>
					)}
					<textarea
						aria-label={label}
						readOnly
						rows={6}
						value={value}
						className="block max-h-64 w-full resize-y rounded-md bg-background/70 p-2 font-mono leading-5"
					/>
					<CopyButton text={value} label={t("Copy")} />
				</div>
			)}
		</details>
	);
}

function Snapshot({ channelId }: { channelId: string }) {
	const { t, locale } = useLanguage();
	const [request, select] = useState<number>();
	const [before, setBefore] = useState<number>();
	const [filter, setFilter] = useState("");
	function showPage(cursor?: number | null) {
		setBefore(cursor ?? undefined);
		select(undefined);
		setFilter("");
	}
	const params = new URLSearchParams();
	if (request !== undefined) params.set("request", String(request));
	if (before !== undefined) params.set("before", String(before));
	const query = useQuery({
		queryKey: ["usage", channelId, "instructions", request, before],
		queryFn: ({ signal }) =>
			requestData(
				RecordedInstructionsSchema,
				`/api/channels/${encodeURIComponent(channelId)}/instructions${params.size ? `?${params}` : ""}`,
				{ signal },
			),
		gcTime: 0,
		retry: false,
	});
	if (query.isError)
		return (
			<div className="mt-2 flex items-center justify-between gap-2" role="alert">
				{t("Instructions unavailable.")}
				{(request !== undefined || before !== undefined) && (
					<Button size="sm" variant="ghost" onClick={() => showPage()}>
						{t("Latest requests")}
					</Button>
				)}
				<Button size="sm" variant="outline" onClick={() => void query.refetch()}>
					{t("Retry")}
				</Button>
			</div>
		);
	if (!query.data)
		return (
			<p role="status" className="mt-2">
				{t("Loading instructions…")}
			</p>
		);
	const saved = query.data;
	const { prompt, toolMenu } = saved;
	const filterable = saved.tools.length > 8;
	const tools = filterable
		? saved.tools.filter((tool) => tool.name.toLowerCase().includes(filter.toLowerCase()))
		: saved.tools;
	return (
		<div className="mt-2 min-w-0 space-y-3 text-xs">
			<p className="text-muted-foreground">
				{t(
					"Saved before the model request. Common credentials are redacted. Check personal details and project text before sharing.",
				)}
			</p>
			{saved.requests.length > 0 && (
				<label className="block space-y-1">
					<span className="font-medium">{t("Saved model request")}</span>
					<select
						aria-label={t("Saved model request")}
						className="w-full min-w-0 rounded-md border border-border bg-background p-2 text-xs"
						value={saved.request?.id ?? ""}
						onChange={(event) => select(Number(event.target.value))}
					>
						{saved.request && !saved.requests.some((item) => item.id === saved.request?.id) && (
							<option value={saved.request.id}>
								{new Date(saved.request.at).toLocaleString(locale)} · {saved.request.provider}/
								{saved.request.modelId} · #{saved.request.id}
							</option>
						)}
						{saved.requests.map((item) => (
							<option key={item.id} value={item.id}>
								{new Date(item.at).toLocaleString(locale)} · {item.provider}/{item.modelId} · #{item.id}
							</option>
						))}
					</select>
				</label>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<Size bytes={saved.bytes} tokens={saved.tokens} />
				{saved.request && (
					<span className="text-muted-foreground">
						{t("Thinking: {level}", { level: saved.request.thinkingLevel })}
					</span>
				)}
				<Button
					size="sm"
					variant="outline"
					onClick={() =>
						downloadBlob(
							new Blob([JSON.stringify(saved, null, 2)], { type: "application/json" }),
							`tome-prompt-${saved.request?.id ?? "saved"}.json`,
						)
					}
				>
					{t("Export prompt details")}
				</Button>
				{saved.next !== null && (
					<Button size="sm" variant="ghost" onClick={() => showPage(saved.next)}>
						{t("Earlier requests")}
					</Button>
				)}
				{before !== undefined && (
					<Button size="sm" variant="ghost" onClick={() => showPage()}>
						{t("Latest requests")}
					</Button>
				)}
				<Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
					{t("Refresh")}
				</Button>
			</div>
			{!saved.request && (
				<p className="text-muted-foreground">{t("Request metadata was not recorded for this saved context.")}</p>
			)}
			<div className="flex items-center justify-between gap-2">
				<span className="font-medium">{t("System instructions")}</span>
				{prompt && <CopyButton text={prompt} label={t("Copy instructions")} />}
			</div>
			<textarea
				aria-label={t("Recorded system instructions")}
				readOnly
				rows={prompt ? 8 : 1}
				value={prompt || t("No system instructions recorded.")}
				className="block max-h-[min(32dvh,20rem)] w-full resize-y overflow-auto rounded-lg bg-background/70 p-3 font-mono leading-5"
			/>
			<section aria-label={t("Prompt sections")}>
				<h4 className="mb-2 font-medium">{t("Prompt sections")}</h4>
				{saved.sections.map((section) => (
					<SavedText
						key={section.key}
						label={section.key}
						text={section.text}
						bytes={section.bytes}
						tokens={section.tokens}
						redacted={section.redacted}
						owner={section.extension}
					/>
				))}
			</section>
			<section aria-label={t("Active tool schemas")}>
				<div className="font-medium">{t("Tool access")}</div>
				<h4 className="mb-2 font-medium">
					{t("Active tool schemas")} · {saved.tools.length}
				</h4>
				<p className="mb-2 whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">
					{toolMenu || t("No tools recorded.")}
				</p>
				{filterable && (
					<Input
						aria-label={t("Filter tool schemas")}
						value={filter}
						onChange={(event) => setFilter(event.target.value)}
					/>
				)}
				{tools.map((tool) => (
					<SavedText
						key={tool.name}
						label={tool.name}
						schema
						nested={tool.nested}
						text={tool.declaration}
						bytes={tool.bytes}
						tokens={tool.tokens}
						redacted={tool.redacted}
						owner={tool.extension}
					/>
				))}
			</section>
			<section aria-label={t("Agent extensions")}>
				<h4 className="mb-2 font-medium">
					{t("Agent extensions")} · {saved.extensions.length}
				</h4>
				{saved.extensions.map((extension) => (
					<details key={extension.name} className="border-t border-border py-2">
						<summary className="cursor-pointer [overflow-wrap:anywhere]">{extension.name}</summary>
						<dl className="mt-2 space-y-1 text-muted-foreground [overflow-wrap:anywhere]">
							<dt>{t("Tools")}</dt>
							<dd>{extension.tools.join(", ") || t("None")}</dd>
							<dt>{t("Prompt sections")}</dt>
							<dd>{extension.sections.join(", ") || t("None")}</dd>
							<dt>{t("Hooks")}</dt>
							<dd>{extension.hooks.join(", ") || t("None")}</dd>
							<dt>{t("Wrappers")}</dt>
							<dd>{extension.wraps.map((wrap) => `${wrap.kind}: ${wrap.target}`).join(", ") || t("None")}</dd>
						</dl>
					</details>
				))}
			</section>
			<p className="text-muted-foreground">
				{t(
					"Token counts are estimates. Provider formatting and request hooks can change the final encoded request.",
				)}
			</p>
		</div>
	);
}

export function RecordedInstructions({ channelId }: { channelId: string }) {
	const t = useLabels();
	const [open, setOpen] = useState(false);
	return (
		<details
			onToggle={(event) => setOpen(event.currentTarget.open)}
			className="mt-2 rounded-xl bg-secondary/60 px-4 py-3 text-sm"
		>
			<summary className="cursor-pointer font-medium">
				<span>{t("Agent instructions")}</span>
				<span className="float-right text-xs font-normal text-muted-foreground">{t("Private")}</span>
			</summary>
			{open && <Snapshot key={channelId} channelId={channelId} />}
		</details>
	);
}
