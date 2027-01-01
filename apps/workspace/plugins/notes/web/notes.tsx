import type { DocumentSelection } from "@/extensions/conversation-views";
import { useLabels } from "@/lib/language";
import { noteAudience, useOfflineNotes } from "./offline-notes.js";
import { notesContract, type NoteChange } from "@tome/shared";
import { DocumentList } from "./document-list";
import { notesClient } from "./notes-client";
import { httpLiveTransport, openLiveResource } from "@tome/kit/live";
import { bindReact } from "@tome/kit/react";

import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";

const LiveBoard = lazy(() => import("./live-board"));
const LiveDocument = lazy(() => import("./live-document"));

const { useResource } = bindReact(useSyncExternalStore);

function notesResource(path: string, guest: boolean) {
	const connection = httpLiveTransport<typeof notesContract>(async (url, init) => {
		const client = await notesClient(guest);
		return client.requestJson(url, init);
	}, path);
	return openLiveResource(
		notesContract,
		{
			...connection,
			async read(after, signal) {
				if (after && !guest && !navigator.onLine) return { kind: "delta", token: after, base: after, edits: [] };
				return connection.read(after, signal);
			},
		},
		{
			pollIntervalMs: 5000,
			subscribe(refresh) {
				window.addEventListener("online", refresh);
				return () => window.removeEventListener("online", refresh);
			},
		},
	);
}

const button = "min-h-9 rounded-lg px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50";
const primary = `${button} bg-primary text-primary-foreground hover:bg-primary/85`;

export default function Notes({
	path,
	guest = false,
	sharing = false,
	selection,
}: {
	path: string;
	guest?: boolean;
	sharing?: boolean;
	selection?: DocumentSelection | undefined;
}) {
	const t = useLabels();

	const view = useMemo(() => notesResource(path, guest), [path, guest]);
	const snapshot = useResource(view);
	const groups = snapshot.status === "ready" ? snapshot.value : [];
	const [id, choose] = useState("");
	const [local, setLocal] = useState("");
	const selected = selection?.id ?? local;
	const select = selection?.choose ?? setLocal;
	const documentGroup = selected ? groups.find((g) => g.documents?.some((d) => d.id === selected)) : undefined;
	// A tool result can open a document before the next scheduled refresh of the groups.
	const entry = documentGroup?.documents?.find((d) => d.id === selected);
	const [known, setKnown] = useState<{ id: string; board: boolean }>();
	useEffect(() => {
		if (!selected || entry) {
			setKnown(entry && { id: entry.id, board: entry.kind === "board" });
			return;
		}
		if (known?.id === selected) return;
		let current = true;
		void view.refresh().then(() => {
			if (current) setKnown({ id: selected, board: false });
		});
		return () => {
			current = false;
		};
	}, [view, entry, selected, known?.id]);
	const isBoard = entry?.kind === "board" || (!entry && known?.id === selected && known.board);
	function back() {
		if (pendingNote) choose(pendingNote.groupId);
		else if (documentGroup) choose(documentGroup.id);
		setProblem("");
		select("");
	}
	const [title, setTitle] = useState("");
	const [creating, setCreating] = useState(false);
	const [pendingNote, setDraft] = useState<{
		groupId: string;
		audience: string;
		text: string;
		editing?: { id: string; revision: number };
		attemptedRevision?: number;
		local?: { id: string; key: string };
	}>();
	const [saveError, setProblem] = useState("");
	const problem = snapshot.status === "unavailable" ? t("Cannot refresh notes.") : saveError;
	const [sending, setBusy] = useState(false);
	const group = groups.find((b) => b.id === id) ?? groups[0];
	const drafts = useOfflineNotes(view, guest ? undefined : group);
	const offline = drafts.offline;
	const busy = sending || drafts.syncing;
	const draft = pendingNote?.groupId === group?.id ? pendingNote : undefined;
	const editing = draft?.editing;
	const audience = noteAudience(group);
	const accessChanged = !!draft && draft.audience !== audience;
	const stale = !!editing && editing.revision !== group?.revision;
	const unconfirmed = draft?.attemptedRevision !== undefined && draft.attemptedRevision !== group?.revision;
	const ready = !busy && !stale && !accessChanged && !unconfirmed && !!draft?.text.trim() && !(offline && draft.local);
	const writable = group && (!guest || group.access === "edit");
	function reset() {
		setDraft(undefined);
	}

	function discard(id: string, saved: boolean) {
		try {
			drafts.discard(id);
			setProblem("");
		} catch {
			setProblem(
				saved
					? t(
							"Note saved, but this browser could not remove the local draft. Discard it when storage is available.",
						)
					: t("Could not discard this local draft. Check browser storage and try again."),
			);
		}
	}
	async function change(operation: NoteChange) {
		if (busy) return;
		if (offline) {
			if (!guest && (operation.action === "add" || operation.action === "edit")) {
				try {
					drafts.save(operation.text, operation.action === "edit" ? operation.note : undefined);
					reset();
					setProblem("");
				} catch {
					setProblem(t("Could not save on this device. Copy your draft before closing."));
				}
			}
			return;
		}
		setBusy(true);
		setProblem("");
		try {
			const result = await view.change(operation);
			if (draft?.local && (operation.action === "add" || operation.action === "edit")) discard(draft.local.id, true);
			if (operation.action === "remove-document") back();
			if (operation.action === "new-document" && "document" in result && result.document) {
				choose(result.id);
				select(result.document);
			}
			if (operation.action === "create") {
				setTitle("");
				setCreating(false);
				reset();
				choose(result.id);
			}
			if (operation.action === "edit" || operation.action === "add" || operation.action === "delete") reset();
		} catch (error) {
			if (draft && operation.action === "add") setDraft({ ...draft, attemptedRevision: operation.revision });
			setProblem(error instanceof Error ? error.message : t("Could not save notes."));
		} finally {
			setBusy(false);
		}
	}

	const editorProps = {
		id: selected,
		path,
		guest,
		busy: busy || offline,
		problem,
		group: documentGroup,
		back,
		change,
	};
	const pendingEditor = (
		<p
			role="status"
			className={guest ? "fixed inset-x-4 bottom-4 z-50 rounded-lg bg-popover p-3 text-sm" : "p-3 text-sm"}
		>
			{isBoard ? t("Opening board…") : t("Opening document…")}
		</p>
	);
	const editor = selected ? (
		<Suspense key={JSON.stringify([path, selected])} fallback={pendingEditor}>
			{!entry && known?.id !== selected ? (
				pendingEditor
			) : isBoard ? (
				<LiveBoard {...editorProps} attach={selection?.attachBoard} />
			) : (
				<LiveDocument {...editorProps} attach={selection?.attach ?? null} />
			)}
		</Suspense>
	) : null;
	if (!guest && editor) return editor;
	const documents = (
		<DocumentList
			key={group?.id}
			group={group}
			guest={guest}
			disabled={busy || offline || !!draft?.text}
			choose={select}
			change={change}
		/>
	);
	const listing = (
		<section aria-label={t("Notes")} className="min-h-0 flex-1 overflow-auto p-3 text-sm">
			<header className="mb-3 flex items-center gap-2">
				<h2 className="font-semibold">{t("Notes")}</h2>
				{group && (
					<span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
						{group.access === "private"
							? t("Private")
							: group.access === "selected"
								? t("Selected people")
								: group.access === "read"
									? t("Shared · read only")
									: t("Shared · editable")}
					</span>
				)}
				{!guest && group && (
					<button
						className={`${button} ms-auto text-primary`}
						type="button"
						disabled={busy || offline || !!draft}
						onClick={() => setCreating(!creating)}
					>
						{creating ? t("Cancel") : "+ New group"}
					</button>
				)}
			</header>
			{!group && snapshot.status === "ready" && documents}
			{!guest && !offline && (!group || creating) && (
				<form
					className="mb-3 flex gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						void change({ action: "create", title });
					}}
				>
					<input
						className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1"
						placeholder={t("Group name")}
						aria-label={t("Group name")}
						maxLength={96}
						value={title}
						onChange={(e) => setTitle(e.target.value)}
					/>
					<button type="submit" className={button} disabled={busy || offline || !!draft || !title.trim()}>
						{t("Create group")}
					</button>
				</form>
			)}
			{problem && (
				<p role="alert" className="text-destructive">
					{problem}
				</p>
			)}
			{!group && snapshot.status === "ready" && (
				<p className="text-muted-foreground">{t("Keep notes with this conversation. New groups are private.")}</p>
			)}
			{group && (
				<fieldset disabled={busy} className="min-w-0 space-y-3">
					<select
						aria-label={t("Note group")}
						className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
						value={group.id}
						disabled={!!draft}
						onChange={(e) => {
							reset();
							choose(e.target.value);
						}}
					>
						{groups.map((b) => (
							<option key={b.id} value={b.id}>
								{b.title}
								{groups.some((g) => g.id !== b.id && g.title === b.title) && b.documents?.[0]
									? ` · ${b.documents[0].title}`
									: ""}
							</option>
						))}
					</select>
					{!guest && !offline && (
						<details>
							<summary className="cursor-pointer text-xs font-medium">{t("Group settings")}</summary>
							{sharing && (
								<>
									<p className="my-2 text-xs text-muted-foreground">
										{t(
											"Sharing includes notes, documents, boards and author names. Only collaborators can edit.",
										)}
									</p>
									<select
										className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
										aria-label={t("Group access")}
										value={group.access}
										onChange={(e) => {
											const access = e.target.value;
											if (
												access === "selected" ||
												access === "private" ||
												access === "read" ||
												access === "edit"
											)
												void change({
													id: group.id,
													revision: group.revision,
													action: "access",
													access,
												});
										}}
									>
										<option value="private">{t("Private")}</option>
										<option value="selected">{t("Selected people")}</option>
										<option value="read">{t("All guests can read")}</option>
										<option value="edit">{t("All collaborators can edit")}</option>
									</select>
									{group.members?.length === 0 && (
										<p className="my-2 text-xs text-muted-foreground">
											{t("Invite people to this discussion to share notes with them.")}
										</p>
									)}
									{group.members?.map((person) => (
										<label key={person.id} className="mt-2 flex items-center justify-between gap-3 text-sm">
											<span className="truncate">{person.name}</span>
											<select
												aria-label={t("Notes for {name}", { name: person.name })}
												className="rounded-md border border-border bg-background px-2 py-1"
												value={person.access}
												onChange={(event) => {
													const access = event.target.value;
													if (
														access === "none" ||
														access === "blocked" ||
														access === "read" ||
														access === "edit"
													)
														void change({
															action: "grant",
															id: group.id,
															revision: group.revision,
															member: person.id,
															access,
														});
												}}
											>
												<option value="none">
													{group.access === "selected" ? t("No access") : t("Use group access")}
												</option>
												<option value="blocked">{t("Block for this person")}</option>
												<option value="read">{t("Can read")}</option>
												<option value="edit">{t("Edit if allowed")}</option>
											</select>
										</label>
									))}
								</>
							)}
							<button
								type="button"
								className={button}
								onClick={() => {
									const title = window.prompt(t("Group name"), group.title);
									if (title?.trim())
										void change({ id: group.id, revision: group.revision, action: "rename", title });
								}}
							>
								{t("Rename")}
							</button>
							<button
								type="button"
								className={`${button} text-destructive`}
								onClick={() => {
									if (window.confirm(t("Delete this group, its notes and its documents?")))
										void change({ id: group.id, revision: group.revision, action: "delete" });
								}}
							>
								{t("Delete group")}
							</button>
						</details>
					)}
					{documents}
					{offline && (
						<p role="status" className="text-xs text-muted-foreground">
							{t("Offline. Drafts saved in this browser sync when you return to this group online.")}
						</p>
					)}
					{drafts.problem && (
						<p role="alert" className="text-xs">
							{drafts.problem}{" "}
							<button type="button" className={button} onClick={drafts.refresh}>
								{t("Retry")}
							</button>
						</p>
					)}
					{drafts.edits.map((edit) => (
						<section key={edit.id} aria-label={t("Local draft")} className="border-s-2 border-border ps-3">
							<p className="text-xs text-muted-foreground">
								{drafts.syncing ? t("Syncing…") : t("Saved on this device")}
							</p>
							<p className="whitespace-pre-wrap break-words">{edit.value}</p>
							{!offline && (
								<button
									type="button"
									className={button}
									disabled={busy || !!draft}
									onClick={() => {
										const existing = group.notes.find((n) => n.id === edit.key);
										setDraft({
											groupId: group.id,
											text: edit.value ?? "",
											local: { id: edit.id, key: edit.key },
											audience,
											...(existing ? { editing: { id: edit.key, revision: group.revision } } : {}),
										});
									}}
								>
									{t("Review draft")}
								</button>
							)}
							<button
								type="button"
								className={button}
								disabled={busy || !!draft}
								onClick={() => {
									if (window.confirm(t("Discard this local draft?"))) discard(edit.id, false);
								}}
							>
								{t("Discard")}
							</button>
						</section>
					))}
					{writable && (
						<form
							onSubmit={(e) => {
								e.preventDefault();
								if (ready && draft)
									void change({
										id: group.id,
										revision: group.revision,
										text: draft.text,
										...(!guest && group.audience ? { audience: group.audience } : {}),
										...(editing
											? { action: "edit", note: editing.id }
											: { action: "add", ...(draft.local ? { localId: draft.local.key } : {}) }),
									});
							}}
						>
							<textarea
								aria-label={t("Note text")}
								maxLength={10000}
								placeholder={t("Write a note…")}
								value={draft?.text ?? ""}
								onChange={(e) =>
									setDraft(
										e.target.value || editing
											? { groupId: group.id, audience, ...draft, text: e.target.value }
											: undefined,
									)
								}
								rows={3}
								className="w-full resize-y rounded-lg border border-border bg-background p-2"
							/>
							{stale ? (
								<p role="alert" className="mb-2 text-xs">
									{t("This group changed. Copy your draft and reopen the note to edit the latest version.")}
								</p>
							) : (
								(unconfirmed || accessChanged) &&
								draft && (
									<div role="alert" className="mb-2 text-xs">
										{unconfirmed
											? t("This group changed. Check whether your note was saved before adding it again.")
											: t("Sharing changed while you were writing. Check who can see this group.")}
										<button
											type="button"
											className={`${button} text-primary`}
											onClick={() => {
												setProblem("");
												setDraft(
													unconfirmed
														? { ...draft, attemptedRevision: group.revision }
														: { ...draft, audience },
												);
											}}
										>
											{unconfirmed ? t("Keep as a new note") : t("Use current access")}
										</button>
									</div>
								)
							)}
							<button type="submit" className={primary} disabled={!ready}>
								{offline ? t("Save on this device") : editing ? t("Save note") : t("Add note")}
							</button>
							{draft && (
								<button
									type="button"
									className={button}
									onClick={() => {
										setProblem("");
										reset();
									}}
								>
									{t("Cancel")}
								</button>
							)}
						</form>
					)}
					{group.notes.map((note, index) => {
						const target = { id: group.id, revision: group.revision, note: note.id };
						return (
							<article key={note.id} className="rounded-xl border border-border bg-card px-3 pt-3 pb-1">
								<p data-quote-source="Note" className="whitespace-pre-wrap break-words">
									{note.text}
								</p>
								<p className="mt-1.5 text-xs text-muted-foreground">
									{note.author} ·{" "}
									{new Date(note.updatedAt).toLocaleString(undefined, {
										month: "short",
										day: "numeric",
										hour: "numeric",
										minute: "2-digit",
									})}
								</p>
								{writable && (
									<div className="-mx-2 mt-1 flex flex-wrap text-muted-foreground">
										<button
											type="button"
											className={button}
											disabled={!!draft}
											onClick={() => {
												setDraft({
													groupId: group.id,
													text: note.text,
													audience,
													editing: { id: note.id, revision: group.revision },
												});
											}}
										>
											{t("Edit note")}
										</button>
										{[-1, 1].map((by) => (
											<button
												key={by}
												type="button"
												className={button}
												aria-label={by < 0 ? t("Move note up") : t("Move note down")}
												disabled={offline || !!editing || !group.notes[index + by]}
												onClick={() => void change({ ...target, action: "move", index: index + by })}
											>
												{by < 0 ? "↑" : "↓"}
											</button>
										))}
										<button
											type="button"
											className={`${button} ms-auto`}
											disabled={offline || !!editing}
											onClick={() => {
												if (window.confirm(t("Delete this note?")))
													void change({ ...target, action: "remove" });
											}}
										>
											{t("Remove")}
										</button>
									</div>
								)}
							</article>
						);
					})}
				</fieldset>
			)}
		</section>
	);
	// The guest editor opens over the list. Keep the opener, scroll position and discussion height intact.
	return guest ? (
		<>
			{group && !offline && listing}
			{editor}
		</>
	) : (
		listing
	);
}
