import { sendableUpdates } from "@codemirror/collab";
import { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import { DocumentFrameSchema, type DocumentFrame, type DocumentSync } from "@tome/shared";
import { ResponseError } from "@tome/kit/client";
import { applyFrame, editorState, pendingEdits, type DocumentWarning } from "./document-editor.js";
import { notesClient } from "./notes-client.js";

export interface SessionView {
	frame: DocumentFrame | undefined;
	text: Text | undefined;
	pending: boolean;
	hasSelection: boolean;
	disconnected: boolean;
	warning: DocumentWarning | "";
	blocked: string;
	recovery: string | undefined;
}

// A panel can close before an acknowledgement. Finish those writes in order. If the host
// is unreachable, offer the unsent copy on reopening without putting shared text on disk.
const closing = new Map<string, Promise<void>>();
const drafts = new Map<string, string>();
const saving = new Set<string>();

function warn(event: BeforeUnloadEvent) {
	event.preventDefault();
}

// Saving can outlive the editor. Release the browser's leave warning only after
// every open or closing editor has saved and the user has cleared any drafts.
function protect(tab: string, pending: boolean) {
	if (pending) saving.add(tab);
	else saving.delete(tab);
	if (saving.size || drafts.size) window.addEventListener("beforeunload", warn);
	else window.removeEventListener("beforeunload", warn);
}

export function attachDocument(root: HTMLElement, path: string, guest: boolean, publish: (state: SessionView) => void) {
	const tab = crypto.randomUUID();
	let editor: EditorView | undefined;
	let frame: DocumentFrame | undefined;
	let blocked = "";
	let warning: SessionView["warning"] = "";
	let retry = 0;
	let inFlight: Promise<void> | undefined;
	let unconfirmed: DocumentSync | undefined;
	let closed = false;
	let discarded = false;
	let deadline = Infinity;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let savedCursors = "";
	const lifetime = new AbortController();
	const previous = closing.get(path);
	const pending = () => !!editor && !!sendableUpdates(editor.state).length;

	function show() {
		if (closed) return;
		const dirty = pending();
		protect(tab, dirty && !discarded);
		publish({
			frame,
			text: editor?.state.doc,
			pending: dirty,
			hasSelection: editor?.state.selection.main.empty === false,
			warning,
			blocked,
			disconnected: retry > 0,
			recovery: drafts.get(path),
		});
	}
	function schedule(ms: number) {
		const due = performance.now() + ms;
		if (closed || blocked || inFlight || due >= deadline) return;
		deadline = due;
		clearTimeout(timer);
		timer = setTimeout(flush, ms);
	}
	function open(first: DocumentFrame) {
		const state = editorState(drafts.has(path) ? { ...first, access: "read" } : first, (message) => {
			warning = message;
			show();
		});
		editor?.destroy();
		editor = new EditorView({
			parent: root,
			state,
			dispatchTransactions(transactions, view) {
				const empty = view.state.selection.main.empty;
				view.update(transactions);
				if (transactions.some((t) => t.docChanged) && pending()) {
					warning = "";
					show();
					if (!retry) schedule(90);
				} else if (transactions.some((t) => t.selection) && !retry && !pending()) {
					if (empty !== view.state.selection.main.empty) show();
					schedule(150);
				}
			},
		});
		savedCursors = "";
	}
	function packet(): DocumentSync {
		if (!editor || !frame) return { tab };
		const updates = pendingEdits(editor.state);
		const { anchor, head } = editor.state.selection.main;
		return {
			tab,
			token: frame.token,
			version: frame.version,
			...(updates.length
				? { updates }
				: editor.hasFocus && frame.access === "edit"
					? { cursor: { anchor, head } }
					: {}),
		};
	}
	async function exchange(message: DocumentSync = unconfirmed ?? packet()) {
		const sending = "version" in message ? (message.updates?.length ?? 0) : 0;
		if (sending) unconfirmed = message;
		try {
			const client = await notesClient(guest);
			const next = await client.requestData(DocumentFrameSchema, path, {
				method: "POST",
				body: JSON.stringify(message),
				signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]),
			});
			if (lifetime.signal.aborted) return;
			const cursors = JSON.stringify(next.people);
			const changed = next.version !== frame?.version || next.title !== frame?.title || cursors !== savedCursors;
			if (next.text !== undefined && !frame) open(next);
			else if (editor && (changed || sending)) {
				try {
					if (sending && next.updates?.filter((step) => step.clientID === frame?.clientID).length !== sending) {
						throw new Error("Missing edit acknowledgement.");
					}
					applyFrame(editor, next);
				} catch {
					blocked = "This edit could not be merged. Review the latest document.";
					show();
					return;
				}
			}
			unconfirmed = undefined;
			frame = next;
			savedCursors = cursors;
			if (changed || retry || sending) {
				retry = 0;
				show();
			}
		} catch (error) {
			if (lifetime.signal.aborted) return;
			if (error instanceof ResponseError && error.status >= 400 && error.status < 500 && error.status !== 429) {
				// A changed audience invalidates the previous cursor. Never resubmit a draft to new readers.
				if (error.status === 409 && !pending() && frame) {
					frame = undefined;
					editor?.destroy();
					editor = undefined;
					retry = 1;
				} else {
					blocked = error.message;
					if (!pending()) {
						editor?.destroy();
						editor = undefined;
						frame = undefined;
					}
				}
			} else retry = Math.min(5000, retry ? retry * 2 : 500);
			show();
		}
	}
	function flush() {
		deadline = Infinity;
		if (inFlight || blocked || closed) return;
		const sent = exchange();
		inFlight = sent;
		void sent.finally(() => {
			inFlight = undefined;
			schedule(retry || (pending() ? 0 : document.hidden ? 3000 : frame?.people.length ? 320 : 750));
		});
	}
	function wake() {
		schedule(0);
	}
	window.addEventListener("online", wake);
	document.addEventListener("visibilitychange", wake);
	if (previous) void previous.then(wake);
	else wake();

	async function drain() {
		try {
			await inFlight;
			while (pending() && !blocked && !retry) await exchange();
			if (editor && pending()) drafts.set(path, editor.state.doc.toString());
		} finally {
			lifetime.abort();
			editor?.destroy();
			closing.delete(path);
			protect(tab, false);
		}
	}
	return {
		selection() {
			if (!frame || !editor || blocked || closed || retry || pending() || frame.agent === "none") return;
			const { empty, from, to } = editor.state.selection.main;
			if (empty) return;
			return { id: frame.id, title: frame.title, version: frame.version, passage: { from, to } };
		},
		retry: wake,
		discard: () => {
			discarded = true;
			drafts.delete(path);
			show();
		},
		close() {
			closed = true;
			clearTimeout(timer);
			window.removeEventListener("online", wake);
			document.removeEventListener("visibilitychange", wake);
			if (!discarded && pending()) closing.set(path, drain());
			else {
				lifetime.abort();
				editor?.destroy();
				protect(tab, false);
			}
		},
	};
}
