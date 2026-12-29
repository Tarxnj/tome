import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { bindReact } from "@tome/kit/react";
import { openHttpObject, type ObjectView } from "@tome/kit/objects";
import {
	chatWidget,
	parseUiExtensionFile,
	widgetPageSize,
	type ChatWidgetSnapshot,
	type WidgetFile,
} from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { sessionObjects } from "@/lib/object-session";
import { LiveWidget } from "./live-widget";
import { requestJson, requestData } from "@/lib/http-client";
import { useLanguage, useLabels } from "@/lib/language";
import type { WidgetStorage } from "./widget-bridge.js";
import { WidgetDraftFrame } from "./widget-draft";
import type { PreviewFile } from "./document-preview";

const { useResource } = bindReact(useSyncExternalStore);
type Widget = ObjectView<typeof chatWidget>;
const selectStyle = "max-w-full min-h-9 rounded-md border border-border bg-background px-2 text-sm tabular-nums";

function Versions({
	file,
	widget,
	value,
	select,
}: {
	file: PreviewFile;
	widget: Widget;
	value: ChatWidgetSnapshot;
	select: (file: PreviewFile) => void;
}) {
	const t = useLabels();
	const [older, setOlder] = useState<WidgetFile[]>([]);
	const [loading, setLoading] = useState(false);
	const [end, setEnd] = useState(false);
	const [failed, setFailed] = useState(false);
	const files = [...new Map([...value.files, ...older].map((file) => [file.id, file])).values()];
	const last = files.at(-1);
	async function earlier(before: number) {
		setLoading(true);
		try {
			const page = await widget.call("earlier", { before });
			setOlder([...files, ...page]);
			setEnd(page.length < widgetPageSize);
			setFailed(false);
		} catch {
			setFailed(true);
		} finally {
			setLoading(false);
		}
	}
	return (
		<>
			<select
				aria-label={t("Widget version")}
				className={selectStyle}
				value={file.id}
				onChange={(e) => {
					const item = files.find((row) => row.id === e.target.value);
					if (item) select(item);
				}}
			>
				{files.map((row) => (
					<option key={row.id} value={row.id}>
						{t("Version {version}", { version: row.version })}
					</option>
				))}
				{!files.some((row) => row.id === file.id) && (
					<option value={file.id}>{t("Version {version}", { version: value.version })}</option>
				)}
			</select>
			{!end && last && last.version > 1 && files.length >= widgetPageSize && (
				<Button variant="ghost" size="sm" disabled={loading} onClick={() => void earlier(last.version)}>
					{failed ? t("Retry") : t("Older versions")}
				</Button>
			)}
		</>
	);
}

function Interactive({
	file,
	html,
	widget,
	value,
	reload,
}: {
	file: PreviewFile;
	html: string;
	widget: Widget;
	value: ChatWidgetSnapshot;
	reload: () => void;
}) {
	const { t, locale } = useLanguage();
	const [{ revision, json: visible }, setSaved] = useState({ revision: value.revision, json: value.json });
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const [from, setFrom] = useState(0);
	const [restoring, setRestoring] = useState(false);
	const [storage] = useState<WidgetStorage>(() => {
		let expected = value.revision;
		let previous = value.json;
		let queued = 0;
		let chain = Promise.resolve(true);
		return {
			initial: value.json,
			save(json) {
				if (queued >= 16) {
					setFailed(true);
					return Promise.reject(new Error("Too many pending saves."));
				}
				queued++;
				setBusy(true);
				chain = chain
					.then(async (ok) => {
						if (!ok) return false;
						try {
							expected = await widget.call("save", { expected, json, previous });
							previous = json;
							setSaved({ revision: expected, json });
							return true;
						} catch {
							setFailed(true);
							return false;
						}
					})
					.finally(() => {
						if (!--queued) setBusy(false);
					});
				return chain;
			},
		};
	});
	const stale = !busy && (value.revision !== revision || value.json !== visible);
	const restore = async () => {
		setRestoring(true);
		try {
			await widget.call("restore", { expected: revision, from });
			reload();
		} catch {
			setFailed(true);
			setRestoring(false);
		}
	};
	const entry = useMemo(() => parseUiExtensionFile(html), [html]);
	return (
		<>
			<div className="flex h-[55dvh] min-h-40 flex-auto flex-col overflow-hidden rounded-lg border border-border bg-card p-3">
				<WidgetDraftFrame attachment={file.id} entry={{ ...entry, key: file.id }} storage={storage} />
			</div>
			<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
				{failed || stale ? (
					<>
						{failed ? (
							<span role="alert">{t("Reload the saved state before making more changes.")}</span>
						) : (
							<span role="status">
								{value.revision === revision
									? t("Changes merged. Reload to see them.")
									: t("New changes saved. Reload to see them.")}
							</span>
						)}
						<Button size="sm" variant="outline" disabled={busy} onClick={reload}>
							{t("Reload")}
						</Button>
					</>
				) : (
					<>
						<span role="status" className="tabular-nums">
							{busy || restoring
								? t("Saving…")
								: revision
									? t("Saved · {revision}", { revision })
									: t("Changes save with this file.")}
						</span>
						{value.history.length > 1 && (
							<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 grow">
								<select
									aria-label={t("Saved state")}
									className={`${selectStyle} w-28 flex-1`}
									value={from}
									disabled={busy || restoring}
									onChange={(e) => setFrom(Number(e.target.value))}
								>
									<option value="0">{t("Saved states")}</option>
									{value.history.slice(1).map((row) => (
										<option key={row.revision} value={row.revision}>
											{t("Revision {revision}", { revision: row.revision })} ·{" "}
											{new Date(row.at).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })}
										</option>
									))}
								</select>
								<Button
									size="sm"
									disabled={!from || busy || restoring}
									onClick={() => void restore()}
									variant="outline"
								>
									{t("Restore")}
								</Button>
							</div>
						)}
					</>
				)}
			</div>
		</>
	);
}

type Props = {
	file: PreviewFile;
	html: string;
	select: (file: PreviewFile) => void;
	open: boolean;
	onOpenChange: (open: boolean) => void;
};
export default function WidgetPreview({ file, html, select, open, onOpenChange }: Props) {
	const [session, setSession] = useState(0);
	const [together, setTogether] = useState(false);
	const [copy, setCopy] = useState<"idle" | "pending" | "done" | "failed">("idle");
	const t = useLabels();
	const widget = useMemo(
		() =>
			sessionObjects.view(chatWidget, file.id, {
				fallback: () =>
					openHttpObject(chatWidget, requestJson, `/api/attachments/${encodeURIComponent(file.id)}/widget`, {
						pollIntervalMs: 3500,
					}),
			}),
		[file.id],
	);
	const state = useResource(widget);
	useEffect(() => {
		if (open && state.status !== "ready") onOpenChange(false);
	}, [open, state.status, onOpenChange]);
	if (state.status === "loading") return <p role="status">{t("Loading…")}</p>;
	if (state.status !== "ready")
		return (
			<Button className="self-start" variant="outline" size="sm" onClick={() => void widget.refresh()}>
				{t("Reload widget history")}
			</Button>
		);
	const value = state.value;
	const entry = parseUiExtensionFile(html);
	const prior = value.copyFrom;
	async function importState(source: NonNullable<ChatWidgetSnapshot["copyFrom"]>) {
		setCopy("pending");
		try {
			await widget.call("copyState", source);
			setCopy("done");
		} catch {
			setCopy("failed");
		}
	}
	return (
		<>
			<div className="flex flex-wrap items-center gap-2">
				<span className="me-auto wrap-anywhere font-medium">{entry.name}</span>
				<Versions file={file} widget={widget} value={value} select={select} />
				<Button
					size="sm"
					variant={open ? "outline" : "default"}
					disabled={copy === "pending"}
					onClick={() => {
						setTogether(false);
						onOpenChange(!open);
					}}
				>
					{open ? t("Stop widget") : t("Run widget")}
				</Button>
				{!open && (
					<Button
						size="sm"
						variant="outline"
						disabled={copy === "pending"}
						onClick={() => {
							setTogether(true);
							onOpenChange(true);
						}}
					>
						{t("Work together")}
					</Button>
				)}
			</div>
			{!open && prior && (
				<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
					<Button
						size="sm"
						variant="outline"
						disabled={copy === "pending"}
						onClick={() => void importState(prior)}
					>
						{t("Copy data from version {version}", { version: prior.version })}
					</Button>
					<span>{t("Only copy data if you trust this version.")}</span>
				</div>
			)}
			{!open && copy === "done" && (
				<span role="status" className="text-xs text-muted-foreground">
					{t("Data copied. The original is unchanged.")}
				</span>
			)}
			{!open && copy === "failed" && (
				<span role="alert" className="text-xs text-destructive">
					{t("Could not confirm the copy. Check the latest version.")}
				</span>
			)}
			{value.viewers > 1 && (
				<p className="text-xs text-muted-foreground" role="status">
					{t("Open in {count} connections", { count: value.viewers })}
				</p>
			)}
			{open && together ? (
				<LiveWidget
					key={file.id}
					path={`/api/attachments/${encodeURIComponent(file.id)}/widget/live`}
					title={entry.name}
					owner={{ id: file.id, html, request: requestData }}
				/>
			) : open ? (
				<Interactive
					key={session}
					file={file}
					widget={widget}
					value={value}
					html={html}
					reload={() => setSession((n) => n + 1)}
				/>
			) : (
				<p className="text-xs text-muted-foreground">
					{t("Run a trusted widget here without installing it. Its saved state stays with this file.")}{" "}
					{t("Work together shares your cursor with people who have access to this widget.")}
				</p>
			)}
		</>
	);
}
