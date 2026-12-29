import type { DocumentSelection } from "@/extensions/conversation-views";
import { useLabels } from "@/lib/language";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowLeft01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { mentionName, documentAgent, trySchema, type NoteChange, type NoteGroup } from "@tome/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { cn } from "@/lib/class-names";
import { DocumentTitle, documentPermissions } from "./document-list";
import { peerColor } from "./document-editor";
import { attachDocument, type SessionView } from "./live-session";
import "./document.css";

const Markdown = lazy(() => import("../../chat/web/message-markdown"));

export default function LiveDocument({
	path,
	id,
	group,
	guest,
	attach,
	busy,
	problem,
	change,
	back,
}: {
	path: string;
	id: string;
	group: NoteGroup | undefined;
	guest: boolean;
	attach: DocumentSelection["attach"];
	busy: boolean;
	problem: string;
	change: (input: NoteChange) => Promise<void>;
	back: () => void;
}) {
	const t = useLabels();

	const [root, setRoot] = useState<HTMLDivElement | null>(null);
	const session = useRef<ReturnType<typeof attachDocument>>(undefined);
	const [view, setView] = useState<SessionView>();
	const [read, setRead] = useState(false);
	const [changingAccess, setChangingAccess] = useState(false);
	const [reload, setReload] = useState(0);
	const [menu, setMenu] = useState<"actions" | "rename">();
	const target = `${path}?document=${encodeURIComponent(id)}`;
	useEffect(() => {
		if (!root) return;
		const active = attachDocument(root, target, guest, setView);
		session.current = active;
		return () => active.close();
	}, [target, guest, root]);

	const frame = view?.frame;
	const summary = group?.documents?.find((d) => d.id === id);
	const title = frame?.title ?? summary?.title ?? t("Document");
	const agent = frame?.agent ?? summary?.agent;
	const pending = view?.pending;
	const blocked = view?.blocked;
	const recovering = view?.recovery !== undefined;
	const enabled = frame && !recovering && !busy && !pending && !blocked && !view?.disconnected;
	const owner = !guest && group && { id: group.id, revision: group.revision, document: id };
	const people = frame?.people ?? [];
	const content = (
		<section aria-label={t("Live document")} className="live-document flex min-h-0 min-w-0 flex-1 flex-col text-sm">
			<header className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
				{!guest && (
					<Button
						size="icon"
						variant="ghost"
						aria-label={t("Back to notes")}
						title={t("Back to notes")}
						onClick={back}
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:-scale-x-100" size={18} aria-hidden="true" />
					</Button>
				)}
				{!guest && (
					<h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight" title={title}>
						{title}
					</h2>
				)}
				{frame && (
					<div className="ms-auto flex items-center gap-0.5 rounded-lg bg-secondary/60 p-0.5">
						{[false, true].map((preview) => (
							<button
								key={String(preview)}
								type="button"
								aria-pressed={read === preview}
								onClick={() => setRead(preview)}
								className={cn(
									"min-h-8 rounded-md px-2.5 text-xs font-medium",
									read === preview
										? "bg-muted text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								{preview ? t("Read") : frame.access === "edit" && !recovering ? t("Edit") : t("Source")}
							</button>
						))}
					</div>
				)}
				{owner && (
					<Button
						size="icon"
						variant="ghost"
						aria-label={t("Document options")}
						aria-expanded={!!menu}
						onClick={() => setMenu(menu ? undefined : "actions")}
					>
						<HugeiconsIcon icon={MoreHorizontalIcon} size={18} aria-hidden="true" />
					</Button>
				)}
			</header>
			{owner && menu === "rename" && (
				<div className="pt-2">
					<DocumentTitle
						initial={title}
						disabled={!enabled}
						cancel={() => setMenu(undefined)}
						submit={(next) => {
							void change({ ...owner, action: "rename-document", title: next });
							setMenu(undefined);
						}}
					/>
				</div>
			)}
			{owner && menu === "actions" && (
				<div className="flex flex-wrap justify-end gap-1 pt-2">
					<Button size="sm" variant="ghost" disabled={!enabled} onClick={() => setMenu("rename")}>
						{t("Rename document")}
					</Button>
					<Button
						size="sm"
						variant="ghost"
						className="text-destructive"
						disabled={!enabled}
						onClick={() => {
							if (frame && window.confirm(t("Delete “{title}” for everyone?", { title })))
								void change({ ...owner, action: "remove-document", version: frame.version });
						}}
					>
						{t("Delete document")}
					</Button>
				</div>
			)}
			{(problem || blocked || view?.warning) && (
				<p role="alert" className="my-2 text-xs text-warning">
					{blocked || problem || (view?.warning && t(view.warning))}
				</p>
			)}
			{view?.disconnected && !blocked && (
				<div role="status" className="flex items-center justify-between gap-2 py-2 text-xs text-warning">
					{pending ? t("Reconnecting… Edits are not saved yet.") : t("Reconnecting…")}
					<Button variant="outline" size="sm" onClick={() => session.current?.retry()}>
						{t("Retry now")}
					</Button>
				</div>
			)}
			{view && (view.recovery !== undefined || (blocked && pending)) && (
				<section className="my-2 space-y-2">
					<p className="text-xs">{t("Copy your unsaved draft before reloading.")}</p>
					<textarea
						aria-label={t("Unsaved draft")}
						className="w-full rounded-md border border-border p-2"
						readOnly
						value={view.recovery ?? view.text?.toString()}
					/>
				</section>
			)}
			{(blocked || view?.recovery !== undefined) && (
				<Button
					variant="outline"
					size="sm"
					onClick={() => {
						if (
							(pending || view?.recovery !== undefined) &&
							!window.confirm(t("Discard unsaved text and load the latest copy?"))
						)
							return;
						session.current?.discard();
						setView(undefined);
						setReload((n) => n + 1);
					}}
				>
					{t("Reload document")}
				</Button>
			)}
			{frame && (
				<div className="flex flex-wrap items-center justify-between gap-2 pt-3 pb-1 text-xs text-muted-foreground">
					<fieldset
						className="flex min-w-0 flex-wrap items-center gap-2"
						aria-label={t("People in this document")}
					>
						{!people.length && (
							<span>
								{guest ? t("Shared") : group?.access === "private" ? t("Private") : t("Shared with group")}
							</span>
						)}
						{people.slice(0, 4).map((p) => (
							<span
								key={p.clientID}
								className="inline-flex max-w-32 items-center gap-1.5"
								title={`${p.name} · ${p.access === "edit" ? t("Can edit") : t("Read only")}`}
							>
								<span style={{ backgroundColor: peerColor(p) }} className="size-1.5 shrink-0 rounded-full" />
								<span className="truncate">{p.name}</span>
							</span>
						))}
						{people.length > 4 && (
							<span
								title={people
									.slice(4)
									.map((p) => p.name)
									.join(", ")}
							>
								+{people.length - 4}
							</span>
						)}
					</fieldset>
					{owner ? (
						<label className="flex items-center gap-1">
							tome
							<select
								aria-label={t("Agent access")}
								value={agent}
								disabled={!enabled}
								className="min-h-8 cursor-pointer rounded-md border border-border bg-background px-1.5 text-foreground"
								title={t(
									"People who can steer the agent may ask it to use this text. Content may be sent to its AI provider.",
								)}
								onChange={(e) => {
									const next = trySchema(documentAgent, e.target.value).data;
									if (!next || next === agent) return;
									// A new audience invalidates the editor's sync token. Reopen with fresh access before typing.
									setChangingAccess(true);
									void change({ ...owner, action: "document-access", agent: next }).finally(() => {
										setView(undefined);
										setChangingAccess(false);
									});
								}}
							>
								<option value="none">{t("No access")}</option>
								<option value="read">{t("Can read")}</option>
								<option value="edit">{t("Can edit")}</option>
								<option value="helpers-read">{t("Read with subagents")}</option>
								<option value="helpers-edit">{t("Edit with subagents")}</option>
							</select>
						</label>
					) : (
						agent && agent !== "none" && <span>{t(documentPermissions[agent])}</span>
					)}
				</div>
			)}
			{owner && menu === "actions" && (
				<p className="mb-2 text-xs text-muted-foreground">
					{t(
						"Agent access lets people steering this chat ask tome to use the document. Text may reach the model provider.",
					)}
				</p>
			)}
			{!frame && !blocked && !view?.disconnected && !changingAccess && (
				<p role="status" className="py-5 text-xs text-muted-foreground">
					{t("Opening document…")}
				</p>
			)}
			<div className="min-h-0 flex-1 overflow-auto">
				{changingAccess ? (
					<p role="status" className="py-5 text-xs text-muted-foreground">
						{t("Saving…")}
					</p>
				) : (
					<div
						key={reload}
						ref={setRoot}
						hidden={read || !!blocked}
						className="h-full rounded-sm focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/30"
					/>
				)}
				{read && view?.text && !blocked && !changingAccess && (
					<div className="py-3">
						<Suspense fallback={<p>{t("Formatting…")}</p>}>
							<Markdown document content={view.text.toString() || "_This document is empty._"} />
						</Suspense>
					</div>
				)}
			</div>
			{frame && !blocked && !changingAccess && (
				<footer className="flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
					<span className="truncate">
						{frame.version || frame.author !== "Owner"
							? t("Last edit by {name}", { name: frame.author })
							: t("New document")}
					</span>
					{owner && attach && !read && agent !== "none" && view?.hasSelection && (
						<Button
							size="sm"
							variant="outline"
							disabled={!enabled}
							onClick={() => {
								const source = session.current?.selection();
								if (source)
									attach({
										kind: "Passage",
										id: source.id,
										version: source.version,
										passage: source.passage,
										name: mentionName(source.title),
										start: 0,
									});
							}}
						>
							{t("Attach passage")}
						</Button>
					)}
					<span role="status" className="shrink-0">
						{frame.access === "read" || recovering
							? t("Read only")
							: pending
								? t("Saving…")
								: view?.disconnected
									? t("Offline")
									: t("Saved")}
					</span>
				</footer>
			)}
		</section>
	);
	if (guest)
		return (
			<Modal
				open
				title={title}
				maxWidth="max-w-3xl"
				onOpenChange={(open) => {
					if (!open) back();
				}}
			>
				<div className="flex h-[min(60dvh,42rem)] min-h-0 flex-col">{content}</div>
			</Modal>
		);
	return <div className="flex min-h-0 flex-1 flex-col px-4 pt-1 pb-4">{content}</div>;
}
