import { useEffect, useMemo, useState } from "react";
import { createClient } from "@tome/kit/client";
import { parseUiExtensionFile, WidgetSourceSchema, WidgetSessionSchema } from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";
import { SandboxFrame } from "../../extension-manager/web/extension-frame";
import { WidgetDraftFrame } from "./widget-draft";
import { openWidgetSession, type WidgetView } from "./widget-session";

const guest = createClient();

type Props = { path: string; title: string; owner?: { id: string; html: string; request: typeof guest.requestData } };

export function LiveWidget({ path, title, owner }: Props) {
	const t = useLabels();
	const [session, setSession] = useState(() => crypto.randomUUID());
	const [view, setView] = useState<WidgetView>();
	const [failed, setFailed] = useState(false);
	const [content, setContent] = useState("");
	const request = owner?.request ?? guest.requestData;
	const html = owner?.html;
	useEffect(() => {
		const load = new AbortController();
		let close: (() => void) | undefined;
		setView(undefined);
		setContent("");
		setFailed(false);
		async function open() {
			const source = html ?? (await guest.requestData(WidgetSourceSchema, path, { signal: load.signal })).html;
			if (load.signal.aborted) return;
			parseUiExtensionFile(source);
			setContent(source);
			close = openWidgetSession(
				session,
				(data, signal) =>
					request(WidgetSessionSchema, path, {
						method: "POST",
						body: JSON.stringify(data),
						...(signal && { signal }),
					}),
				(fresh) => {
					setView(fresh);
					setFailed(!fresh);
				},
			);
		}
		void open().catch(() => {
			if (!load.signal.aborted) setFailed(true);
		});
		return () => {
			load.abort();
			close?.();
		};
	}, [path, html, request, session]);
	const entry = useMemo(
		() => (content ? { ...parseUiExtensionFile(content), key: path } : undefined),
		[content, path],
	);
	if (failed)
		return (
			<div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
				{t("The widget stopped. Check access and reload to see the latest saved state.")}
				<Button size="sm" variant="outline" onClick={() => setSession(crypto.randomUUID())}>
					{t("Reload")}
				</Button>
			</div>
		);
	if (!view || !entry)
		return (
			<p className="text-sm" role="status">
				{t("Loading…")}
			</p>
		);
	const dark = document.documentElement.classList.contains("dark");
	return (
		<>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
				<section
					aria-label={t("People in this widget")}
					className="flex min-w-0 grow flex-wrap items-center gap-1.5"
				>
					{view.people.map((peer) => (
						<bdi
							key={peer.id}
							className="inline-flex max-w-40 items-center truncate rounded-full bg-muted px-2 py-1"
						>
							{peer.name}
						</bdi>
					))}
					{view.people.length === 0 ? t("Waiting for others") : null}
				</section>
				<span role="status">
					{view.self.access === "read"
						? t("Read only")
						: view.busy
							? t("Saving…")
							: view.revision
								? t("Saved · {revision}", { revision: view.revision })
								: t("Changes save with this file.")}
				</span>
			</div>
			<section
				className="flex h-[55dvh] min-h-40 flex-auto flex-col overflow-hidden rounded-lg border border-border bg-card p-3"
				aria-label={title}
			>
				<div className="relative flex min-h-0 flex-1 flex-col">
					{owner ? (
						<WidgetDraftFrame attachment={owner.id} entry={entry} storage={view.storage} />
					) : (
						<SandboxFrame
							guest
							entry={entry}
							view="widget"
							fill
							storage={view.storage}
							resolvedTheme={dark ? "dark" : "light"}
							accent={dark ? "#9bcaff" : "#1759b2"}
						/>
					)}
					{view.people.map(
						({ id, presence: { cursor }, name }) =>
							cursor && (
								<span
									key={id}
									aria-hidden
									data-widget-cursor=""
									className="absolute z-10 pointer-events-none flex max-w-32 items-start"
									style={{
										left: `${cursor.x * 100}%`,
										top: `${cursor.y * 100}%`,
										transform:
											"translate(" +
											(cursor.x > 0.65 ? "-100%" : "0") +
											"," +
											(cursor.y > 0.85 ? "-100%" : "0") +
											")",
									}}
								>
									<bdi
										className="truncate rounded-full bg-foreground px-2 py-0.5 text-[11px] leading-[16px] text-background shadow-sm"
										style={{
											borderTopLeftRadius: cursor.x <= 0.65 ? 0 : undefined,
											borderTopRightRadius: cursor.x > 0.65 ? 0 : undefined,
										}}
									>
										{name}
									</bdi>
								</span>
							),
					)}
				</div>
			</section>
		</>
	);
}

export function GuestWidget({ path, title }: Pick<Props, "path" | "title">) {
	const t = useLabels();
	const [open, setOpen] = useState(false);
	return (
		<section className="flex min-w-0 flex-col gap-2 border-b border-border px-4 py-3 text-sm">
			<button
				type="button"
				className="self-start text-start underline wrap-anywhere"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{open ? t("Stop {item}", { item: title }) : t("Run {item}", { item: title })}
			</button>
			<p className="text-xs text-muted-foreground">
				{t("Run only widgets you trust. People here can see your cursor and shared changes.")}
			</p>
			{open && <LiveWidget path={path} title={title} />}
		</section>
	);
}
