import { NoteGroupSchema } from "@tome/shared";
import { Type } from "typebox";
import type { NoteGroup, NoteChange } from "@tome/shared";
import { useCallback, useEffect, useRef, useState } from "react";

const button = "min-h-9 rounded-lg px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50";
const primary = `${button} bg-primary text-primary-foreground hover:bg-primary/85`;

export default function Notes({
	path,
	guest = false,
	sharing = false,
}: {
	path: string;
	guest?: boolean;
	sharing?: boolean;
}) {
	const [groups, setGroups] = useState<NoteGroup[]>([]);
	const [id, choose] = useState("");
	const [title, setTitle] = useState("");
	const [creating, setCreating] = useState(false);
	const [pendingNote, setDraft] = useState<{
		groupId: string;
		audience: string;
		text: string;
		editing?: { id: string; revision: number };
	}>();
	const [problem, setProblem] = useState("");
	const [busy, setBusy] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const pending = useRef(0);
	const group = groups.find((b) => b.id === id) ?? groups[0];
	const draft = pendingNote?.groupId === group?.id ? pendingNote : undefined;
	const editing = draft?.editing;
	const audience = JSON.stringify([
		group?.access,
		group?.members?.filter((m) => m.access !== "none").map((m) => [m.id, m.access]),
	]);
	const accessChanged = !!draft && draft.audience !== audience;
	const stale = !!editing && editing.revision !== group?.revision;
	const writable = group && (!guest || group.access === "edit");
	const read = useCallback(async () => {
		const seq = ++pending.current;
		try {
			const data: NoteGroup[] = guest
				? await fetch(path).then((res) => {
						if (!res.ok) throw new Error();
						return res.json();
					})
				: await (await import("@/lib/http-client")).requestData(Type.Array(NoteGroupSchema), path);
			if (seq !== pending.current) return;
			setGroups(data);
			setProblem((current) => (current === "Cannot refresh notes." ? "" : current));
			setLoaded(true);
		} catch {
			if (seq !== pending.current) return;
			if (guest) setGroups([]);
			setProblem("Cannot refresh notes.");
		}
	}, [guest, path]);
	useEffect(() => {
		void read();
		const timer = setInterval(read, 5000);
		return () => {
			clearInterval(timer);
			pending.current++;
		};
	}, [read]);
	function reset() {
		setDraft(undefined);
	}

	async function change(operation: NoteChange) {
		if (busy) return;
		setBusy(true);
		setProblem("");
		try {
			const init = { method: "POST", body: JSON.stringify(operation) };
			let result: { id: string };
			if (guest) {
				const response = await fetch(path, init);
				if (!response.ok) throw new Error((await response.json()).error);
				result = await response.json();
			} else
				result = await (await import("@/lib/http-client")).requestData(
					Type.Object({ id: Type.String() }),
					path,
					init,
				);
			if (operation.action === "create") {
				setTitle("");
				setCreating(false);
				reset();
				choose(result.id);
			}
			if (operation.action === "edit" || operation.action === "add" || operation.action === "delete") reset();
		} catch (error) {
			setProblem(error instanceof Error ? error.message : "Could not save notes.");
		} finally {
			await read();
			setBusy(false);
		}
	}

	if (guest && !group) return null;
	return (
		<section aria-label="Notes" className="min-h-0 flex-1 overflow-auto p-3 text-sm">
			<header className="mb-3 flex items-center gap-2">
				<h2 className="font-semibold">Notes</h2>
				{group && (
					<span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
						{group.access === "private"
							? "Private"
							: group.access === "selected"
								? "Selected people"
								: group.access === "read"
									? "Shared · read only"
									: "Shared · editable"}
					</span>
				)}
				{!guest && group && (
					<button
						className={`${button} ml-auto text-primary`}
						type="button"
						disabled={busy || !!draft}
						onClick={() => setCreating(!creating)}
					>
						{creating ? "Cancel" : "+ New group"}
					</button>
				)}
			</header>
			{!guest && (!group || creating) && (
				<form
					className="mb-3 flex gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						void change({ action: "create", title });
					}}
				>
					<input
						className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1"
						placeholder="Group name"
						aria-label="Group name"
						maxLength={96}
						value={title}
						onChange={(e) => setTitle(e.target.value)}
					/>
					<button type="submit" className={button} disabled={busy || !!draft || !title.trim()}>
						Create group
					</button>
				</form>
			)}
			{problem && (
				<p role="alert" className="text-destructive">
					{problem}
				</p>
			)}
			{!group && loaded && (
				<p className="text-muted-foreground">Keep notes with this conversation. New groups are private.</p>
			)}
			{group && (
				<fieldset disabled={busy} className="min-w-0 space-y-3">
					<select
						aria-label="Note group"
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
							</option>
						))}
					</select>
					{!guest && (
						<details>
							<summary className="cursor-pointer text-xs font-medium">Group settings</summary>
							{sharing && (
								<>
									<p className="my-2 text-xs text-muted-foreground">
										Sharing includes all notes and author names. Only collaborators can edit.
									</p>
									<select
										className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
										aria-label="Group access"
										value={group.access}
										onChange={(e) => {
											const access = e.target.value;
											if (
												access === "selected" ||
												access === "private" ||
												access === "read" ||
												access === "edit"
											)
												void change({ id: group.id, revision: group.revision, action: "access", access });
										}}
									>
										<option value="private">Private</option>
										<option value="selected">Selected people</option>
										<option value="read">All guests can read</option>
										<option value="edit">All collaborators can edit</option>
									</select>
									{group.members?.length === 0 && (
										<p className="my-2 text-xs text-muted-foreground">
											Invite people to this discussion to share notes with them.
										</p>
									)}
									{group.members?.map((person) => (
										<label key={person.id} className="mt-2 flex items-center justify-between gap-3 text-sm">
											<span className="truncate">{person.name}</span>
											<select
												aria-label={`Notes for ${person.name}`}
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
													{group.access === "selected" ? "No access" : "Use group access"}
												</option>
												<option value="blocked">Block for this person</option>
												<option value="read">Can read</option>
												<option value="edit">Edit if allowed</option>
											</select>
										</label>
									))}
								</>
							)}
							<button
								type="button"
								className={button}
								onClick={() => {
									const title = window.prompt("Group name", group.title);
									if (title?.trim())
										void change({ id: group.id, revision: group.revision, action: "rename", title });
								}}
							>
								Rename
							</button>
							<button
								type="button"
								className={`${button} text-destructive`}
								onClick={() => {
									if (window.confirm("Delete this group and all its notes?"))
										void change({ id: group.id, revision: group.revision, action: "delete" });
								}}
							>
								Delete group
							</button>
						</details>
					)}
					{writable && (
						<form
							onSubmit={(e) => {
								e.preventDefault();
								if (draft && !stale && !accessChanged && draft.text.trim())
									void change({
										id: group.id,
										revision: group.revision,
										text: draft.text,
										...(editing ? { action: "edit", note: editing.id } : { action: "add" }),
									});
							}}
						>
							<textarea
								aria-label="Note text"
								maxLength={10000}
								placeholder="Write a note…"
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
									This group changed. Copy your draft and reopen the note to edit the latest version.
								</p>
							) : (
								accessChanged &&
								draft && (
									<div role="alert" className="mb-2 text-xs">
										Sharing changed while you were writing. Check who can see this group.
										<button
											type="button"
											className={`${button} text-primary`}
											onClick={() => setDraft({ ...draft, audience })}
										>
											Use current access
										</button>
									</div>
								)
							)}
							<button
								type="submit"
								className={primary}
								disabled={busy || stale || accessChanged || !draft?.text.trim()}
							>
								{editing ? "Save note" : "Add note"}
							</button>
							{draft && (
								<button type="button" className={button} onClick={reset}>
									Cancel
								</button>
							)}
						</form>
					)}
					{group.notes.map((note, index) => {
						const target = { id: group.id, revision: group.revision, note: note.id };
						return (
							<article key={note.id} className="rounded-xl border border-border bg-card px-3 pt-3 pb-1">
								<p className="whitespace-pre-wrap break-words">{note.text}</p>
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
											Edit note
										</button>
										{[-1, 1].map((by) => (
											<button
												key={by}
												type="button"
												className={button}
												aria-label={by < 0 ? "Move note up" : "Move note down"}
												disabled={!!editing || !group.notes[index + by]}
												onClick={() => void change({ ...target, action: "move", index: index + by })}
											>
												{by < 0 ? "↑" : "↓"}
											</button>
										))}
										<button
											type="button"
											className={`${button} ml-auto`}
											disabled={!!editing}
											onClick={() => {
												if (window.confirm("Delete this note?"))
													void change({ ...target, action: "remove" });
											}}
										>
											Remove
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
}
