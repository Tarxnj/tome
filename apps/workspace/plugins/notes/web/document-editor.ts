import { utf8ByteLength } from "@tome/kit/output";
import { collab, sendableUpdates, receiveUpdates, getSyncedVersion } from "@codemirror/collab";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { ChangeSet, EditorState, StateEffect, StateField, Transaction, type Text } from "@codemirror/state";
import { EditorView, Decoration, WidgetType, keymap, placeholder } from "@codemirror/view";
import {
	documentLimit,
	documentBatch,
	documentSpliceLimit,
	type DocumentPeer,
	type DocumentFrame,
	type TextChanges,
} from "@tome/shared";

const warnings = {
	length: "A document can contain up to 2,097,152 UTF-16 units.",
	characters: "Select whole characters and try again.",
	nul: "Paste plain text without null characters.",
	splices: `Edit up to ${documentSpliceLimit} places at a time.`,
} as const;
export type DocumentWarning = (typeof warnings)[keyof typeof warnings];

const colors = ["#86d6c8", "#d2adfa", "#80baf8", "#f6bc85", "#ef9db2"];
export function peerColor(peer: DocumentPeer) {
	return colors[Number.parseInt(peer.clientID.slice(0, 4), 16) % colors.length];
}

function insidePair(text: Text, at: number) {
	return /[\uDC00-\uDFFF]/.test(text.sliceString(at, at + 1));
}

class Caret extends WidgetType {
	constructor(readonly peer: DocumentPeer) {
		super();
	}
	override eq(other: Caret) {
		return other.peer.clientID === this.peer.clientID && other.peer.name === this.peer.name;
	}
	toDOM() {
		const node = document.createElement("span");
		node.className = "document-caret";
		node.title = this.peer.name;
		node.style.borderColor = peerColor(this.peer) ?? "";
		return node;
	}
}
const selections = StateEffect.define<DocumentPeer[]>();
const cursors = StateField.define({
	create: () => Decoration.none,
	update(previous, transaction) {
		const peers = transaction.effects.find((effect) => effect.is(selections))?.value;
		if (!peers) return previous.map(transaction.changes);
		return Decoration.set(
			peers.flatMap((peer) => {
				if (!peer.cursor) return [];
				const { anchor, head } = peer.cursor;
				const doc = transaction.newDoc;
				if (Math.max(anchor, head) > doc.length || insidePair(doc, anchor) || insidePair(doc, head)) return [];
				const ranges = [Decoration.widget({ widget: new Caret(peer), side: 1 }).range(head)];
				if (head !== anchor)
					ranges.push(
						Decoration.mark({ class: "document-selection" }).range(
							Math.min(head, anchor),
							Math.max(head, anchor),
						),
					);
				return ranges;
			}),
			true,
		);
	},
	provide: (field) => EditorView.decorations.from(field),
});

// Browser text diffs can replace just the differing half of an emoji. Expand those
// replacements before undo history and collaboration record the transaction.
function localEdit(transaction: Transaction, warn: (message: DocumentWarning) => void) {
	const before = transaction.startState.doc;
	const changes: TextChanges = [];
	let expanded = false;
	let invalid: DocumentWarning | undefined;
	transaction.changes.iterChanges((from, to, start, end, text) => {
		const left = insidePair(before, from) ? 1 : 0;
		const right = insidePair(before, to) ? 1 : 0;
		let insert = text.toString();
		if (left || right) {
			if (!insert || from - left < (changes.at(-1)?.to ?? 0)) invalid = warnings.characters;
			insert = transaction.newDoc.sliceString(start - left, end + right);
			expanded = true;
		}
		if (/[\uD800-\uDFFF]/u.test(insert)) invalid = warnings.characters;
		if (insert.includes("\0")) invalid = warnings.nul;
		changes.push({ from: from - left, to: to + right, insert });
	}, true);
	if (invalid) warn(invalid);
	else if (changes.length > documentSpliceLimit) warn(warnings.splices);
	else if (transaction.changes.newLength > documentLimit) warn(warnings.length);
	else return expanded ? { ...transaction, changes, selection: transaction.newSelection } : transaction;
	return [];
}

export function editorState(frame: DocumentFrame, warn: (message: DocumentWarning) => void) {
	const readOnly = frame.access !== "edit";
	const nonce = document.querySelector<HTMLMetaElement>('meta[name="tome-style"]')?.nonce;
	return EditorState.create({
		doc: frame.text ?? "",
		extensions: [
			collab({ startVersion: frame.version, clientID: frame.clientID }),
			history(),
			keymap.of([...defaultKeymap, ...historyKeymap]),
			EditorView.lineWrapping,
			EditorView.cspNonce.of(nonce ?? ""),
			EditorState.readOnly.of(readOnly),
			EditorView.editable.of(!readOnly),
			EditorView.contentAttributes.of({
				"aria-label": "Document text",
				"aria-readonly": String(readOnly),
				"aria-multiline": "true",
				tabindex: "0",
				spellcheck: "true",
			}),
			placeholder(readOnly ? "This document is empty." : "Start writing in Markdown…"),
			cursors,
			EditorState.transactionFilter.of((transaction) => {
				if (!transaction.docChanged || transaction.annotation(Transaction.remote)) return transaction;
				return localEdit(transaction, warn);
			}),
		],
	});
}

// Send whole editor transactions, preserving the boundaries used to acknowledge undo and redo.
export function pendingEdits(state: EditorState) {
	const updates: TextChanges[] = [];
	let size = 0;
	for (const { changes } of sendableUpdates(state).slice(0, documentBatch)) {
		const patches: TextChanges = [];
		changes.iterChanges((from, to, _start, _end, text) => patches.push({ from, to, insert: text.toString() }), true);
		const bytes = utf8ByteLength(JSON.stringify(patches));
		if (size + bytes > 100_000 && updates.length) break;
		updates.push(patches);
		size += bytes;
	}
	return updates;
}

export function applyFrame(view: EditorView, frame: DocumentFrame) {
	const incoming = frame.updates;
	if (!incoming || frame.version !== getSyncedVersion(view.state) + incoming.length)
		throw new Error("This document changed. Reopen the latest version.");
	if (incoming.length) {
		const pending = sendableUpdates(view.state);
		let length = pending[0]?.changes.length ?? view.state.doc.length;
		const steps = incoming.map((step) => {
			const changes = ChangeSet.of(step.changes, length);
			length = changes.newLength;
			return { clientID: step.clientID, changes };
		});
		view.dispatch(receiveUpdates(view.state, steps));
	}
	if (!sendableUpdates(view.state).length) view.dispatch({ effects: selections.of(frame.people) });
}
