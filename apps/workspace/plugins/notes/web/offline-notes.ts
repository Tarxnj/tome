import type { NoteGroup, notesContract } from "@tome/shared";
import type { LiveResource } from "@tome/spine/live";
import { openOutbox, type PendingEdit, type OfflineTarget } from "@tome/spine/offline";
import { Type } from "typebox";
import { useEffect, useState, useSyncExternalStore } from "react";

const content = Type.Union([Type.Null(), Type.String({ minLength: 1, maxLength: 10000, pattern: "\\S" })]);
type QueuedNote = PendingEdit<string | null>;

function listen(notify: () => void) {
	window.addEventListener("offline", notify);
	window.addEventListener("online", notify);
	return () => {
		window.removeEventListener("offline", notify);
		window.removeEventListener("online", notify);
	};
}
function queue(id: string) {
	return openOutbox(content, `owner/notes/${id}`, window.localStorage);
}
export function noteAudience(group: NoteGroup | undefined) {
	return group?.audience ?? group?.access ?? "";
}
function version(group: NoteGroup, key: string) {
	return {
		revision: group.revision,
		audience: noteAudience(group),
		value: group.notes.find((n) => n.id === key)?.text ?? null,
	};
}

export function offlineNoteTarget(
	view: Pick<LiveResource<typeof notesContract>, "refresh" | "getSnapshot" | "change">,
	id: string,
	active: () => boolean,
): OfflineTarget<string | null> {
	return {
		async read(key) {
			await view.refresh();
			const snapshot = view.getSnapshot();
			const latest = snapshot.status === "ready" && snapshot.value.find((g) => g.id === id);
			if (!latest || !active()) throw new Error("Notes unavailable.");
			return version(latest, key);
		},
		async write(key, revision, text, audience) {
			if (!active() || !text) throw new Error("Draft unavailable.");
			const snapshot = view.getSnapshot();
			const latest = snapshot.status === "ready" && snapshot.value.find((g) => g.id === id);
			if (!latest || latest.audience !== audience || latest.revision !== revision) throw new Error("Notes changed.");
			const edit = { id, revision, text, audience };
			if (latest.notes.some((n) => n.id === key)) await view.change({ ...edit, action: "edit", note: key });
			else await view.change({ ...edit, action: "add", localId: key });
		},
	};
}

/** Only an explicitly saved owner draft goes to disk. Read grants and content again before sending it. */
export function useOfflineNotes(view: LiveResource<typeof notesContract>, group: NoteGroup | undefined) {
	const offline = useSyncExternalStore(listen, () => !navigator.onLine);
	const groupId = group?.id;
	const [cycle, retry] = useState(0);
	const [current, show] = useState<{ id: string; cycle: number; edits: QueuedNote[]; problem: string }>();
	const [syncing, sync] = useState(false);
	const refresh = () => retry((n) => n + 1);
	useEffect(() => {
		if (!groupId) return;
		const id = groupId;
		let disposed = false;
		async function check() {
			sync(false);
			try {
				const outbox = queue(id);
				const edits = outbox.pending();
				show({ id, cycle, edits, problem: "" });
				if (!edits.length || offline) return;
				sync(true);
				const conflicts = await outbox.flush(offlineNoteTarget(view, id, () => !disposed));
				if (!disposed)
					show({
						id,
						cycle,
						edits: outbox.pending(),
						problem: conflicts.length
							? conflicts.some((c) => c.reason === "audience")
								? "Sharing changed. Review who can see your draft."
								: "Notes changed. Review your draft before saving."
							: "",
					});
			} catch {
				if (!disposed)
					show((previous) => ({
						id,
						cycle,
						edits: previous?.id === id ? previous.edits : [],
						problem: "Could not sync local drafts. Check your connection and browser storage.",
					}));
			} finally {
				if (!disposed) sync(false);
			}
		}
		void check();
		return () => {
			disposed = true;
		};
	}, [view, groupId, offline, cycle]);
	return {
		offline,
		syncing: !!group && syncing,
		edits: current?.cycle === cycle && current.id === groupId ? (current?.edits ?? []) : [],
		problem: current?.cycle === cycle && current.id === groupId ? current?.problem : "",
		refresh,
		save(text: string, note?: string) {
			if (!group?.audience) throw new Error("No note group.");
			const key = note ?? crypto.randomUUID();
			queue(group.id).stage(key, version(group, key), text);
			refresh();
		},
		discard(id: string) {
			if (!group) return;
			queue(group.id).discard(id);
			refresh();
		},
	};
}
