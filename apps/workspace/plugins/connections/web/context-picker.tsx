import { useLabels } from "@/lib/language";
import { useId, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Type } from "typebox";
import { AppCatalogSchema, type AppCatalog, type AppContextRequest, type McpServerConfig } from "@tome/shared";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { resourceTemplate } from "./resource-template";

type Props = {
	apps: McpServerConfig[];
	channelId: string;
	insert: (body: string) => void;
	close: () => void;
};

export default function ContextPicker({ apps, channelId, close, insert }: Props) {
	const t = useLabels();

	const [selected, setSelected] = useState(apps[0]?.id);
	const app = apps.find((a) => a.id === selected);
	return (
		<Modal
			title={t("Add from an app")}
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<div className="space-y-4">
				{(apps.length > 1 || (!app && apps.length > 0)) && (
					<select
						aria-label={t("Connected app")}
						className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm"
						value={app?.id ?? ""}
						onChange={(e) => setSelected(e.target.value)}
					>
						{!app && (
							<option value="" disabled>
								{t("Choose another app")}
							</option>
						)}
						{apps.map((a) => (
							<option key={a.id} value={a.id}>
								{a.name}
							</option>
						))}
					</select>
				)}
				{app ? (
					<Catalog
						key={`${channelId}:${app.id}:${app.updatedAt}`}
						app={app}
						channelId={channelId}
						insert={insert}
						close={close}
					/>
				) : (
					<p role="alert" className="text-sm">
						{apps.length
							? t("The selected app is no longer available. Choose another app to continue.")
							: t("This app is no longer available here. Close this window and check Apps.")}
					</p>
				)}
			</div>
		</Modal>
	);
}

type Selection = AppCatalog[keyof AppCatalog][number];
const contentSchema = Type.Object({ text: Type.String() });

function Catalog({ app, channelId, close, insert }: Omit<Props, "apps"> & { app: McpServerConfig }) {
	const t = useLabels();

	const path = `/api/apps/${encodeURIComponent(app.id)}/context`;
	const [item, setItem] = useState<Selection>();
	const formId = useId();
	const [preview, setPreview] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const current = useRef<AbortController | null>(null);
	useEffect(() => () => current.current?.abort(), []);
	const query = useQuery({
		queryKey: ["app-catalog", app.id, channelId, app.updatedAt],
		queryFn: ({ signal }) =>
			requestData(AppCatalogSchema, path, {
				method: "POST",
				body: JSON.stringify({ channelId, action: "list" }),
				signal,
			}),
		retry: false,
		gcTime: 0,
		staleTime: Infinity,
	});
	const { resources = [], resourceTemplates = [], prompts = [] } = query.data ?? {};
	async function open(input: AppContextRequest) {
		if (current.current) return;
		setError("");
		setBusy(true);
		const controller = new AbortController();
		current.current = controller;
		try {
			const reply = await requestData(contentSchema, path, {
				method: "POST",
				body: JSON.stringify(input),
				signal: controller.signal,
			});
			if (!controller.signal.aborted) setPreview(reply.text);
		} catch (e) {
			if (!controller.signal.aborted) setError(e instanceof Error ? e.message : t("Couldn’t load this item."));
		} finally {
			if (current.current === controller) {
				current.current = null;
				setBusy(false);
			}
		}
	}
	function back() {
		current.current?.abort();
		current.current = null;
		setItem(undefined);
		setError("");
		setPreview("");
		setBusy(false);
	}
	if (query.isPending)
		return (
			<p role="status" className="text-sm text-muted-foreground">
				{t("Loading {name}…", { name: app.name })}
			</p>
		);
	if (query.isError)
		return (
			<div role="alert" className="space-y-2 text-sm">
				<p>{query.error.message}</p>
				<Button size="sm" onClick={() => void query.refetch()}>
					{t("Retry")}
				</Button>
			</div>
		);
	if (!item)
		return (
			<div className="space-y-3">
				<p className="text-xs text-muted-foreground">
					{t("Review text from {name} before adding it to your draft.", { name: app.name })}
				</p>
				{!resources.length && !resourceTemplates.length && !prompts.length && (
					<p className="text-sm">{t("No resources or prompts available.")}</p>
				)}
				{[
					{ title: t("Resources"), items: resources },
					{ title: t("Look up a resource"), items: resourceTemplates },
					{ title: t("Prompts"), items: prompts },
				].map(
					({ title, items }) =>
						items.length > 0 && (
							<section key={title}>
								<h3 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h3>
								<ul className="divide-y divide-border">
									{items.map((entry) => (
										<li
											key={
												"uri" in entry ? entry.uri : "uriTemplate" in entry ? entry.uriTemplate : entry.name
											}
										>
											<button
												type="button"
												className="w-full rounded-md py-2 px-2 text-start text-sm wrap-anywhere hover:bg-secondary focus-visible:outline-ring"
												onClick={() => {
													setItem(entry);
													if ("uri" in entry) void open({ channelId, action: "resource", uri: entry.uri });
												}}
											>
												<span className="block font-medium">{entry.name}</span>
												{entry.description && (
													<span className="block text-xs text-muted-foreground">{entry.description}</span>
												)}
											</button>
										</li>
									))}
								</ul>
							</section>
						),
				)}
			</div>
		);
	const template = "uriTemplate" in item ? resourceTemplate(item.uriTemplate) : undefined;
	const invalidAddress = "uriTemplate" in item && !template;
	const fields = template?.fields ?? ("arguments" in item ? item.arguments : undefined);
	return (
		<div className="space-y-3">
			<h3 className="text-sm font-medium wrap-anywhere">
				{app.name} · {item.name}
			</h3>
			{invalidAddress && (
				<p role="alert" className="text-sm">
					{t("tome can’t open this address. Ask the app provider to check its resource template.")}
				</p>
			)}
			{!preview && !("uri" in item) && !invalidAddress && (
				<form
					className="space-y-3"
					onSubmit={(event) => {
						event.preventDefault();
						const args = new FormData(event.currentTarget);
						const values = Object.fromEntries(
							Array.from(args).filter(
								(pair): pair is [string, string] => typeof pair[1] === "string" && pair[1] !== "",
							),
						);
						if (!template) return void open({ channelId, action: "prompt", name: item.name, arguments: values });
						const uri = template.address(values);
						if (uri) void open({ channelId, action: "resource", uri });
						else setError(t("Use shorter values to open this resource."));
					}}
				>
					{fields?.map((arg, index) => (
						<label htmlFor={`${formId}-${index}`} className="block space-y-1 text-xs" key={arg.name}>
							<span className="block wrap-anywhere">
								{arg.name}
								{!arg.required && " (optional)"}
							</span>
							<Input
								id={`${formId}-${index}`}
								required={arg.required}
								name={arg.name}
								placeholder={arg.description}
								disabled={busy}
								autoComplete="off"
							/>
						</label>
					))}
					<p className="text-xs text-muted-foreground">
						{t("Preview sends these inputs to {name}.", { name: app.name })}
					</p>
					<Button type="submit" size="sm" disabled={busy}>
						{template ? t("Preview resource") : t("Preview prompt")}
					</Button>
				</form>
			)}
			{busy && (
				<p role="status" className="text-sm">
					{t("Loading…")}
				</p>
			)}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			{preview && (
				<div className="max-h-[42dvh] overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-lg border border-border bg-background p-3 text-sm">
					{preview}
				</div>
			)}
			<div className="flex items-center justify-between gap-2">
				<Button variant="ghost" size="sm" onClick={back}>
					{t("Back")}
				</Button>
				{preview && (
					<Button
						size="sm"
						onClick={() => {
							insert(`> ${preview.split(/\r\n?|\n/).join("\n> ")}`);
							close();
						}}
					>
						{t("Insert in draft")}
					</Button>
				)}
			</div>
		</div>
	);
}
