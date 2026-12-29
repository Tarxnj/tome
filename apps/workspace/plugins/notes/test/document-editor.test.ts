import { undo } from "@codemirror/commands";
import { DocumentSyncSchema, trySchema } from "@tome/shared";
import { expect, it, vi } from "vitest";
import { editorState, pendingEdits } from "../web/document-editor.js";

function open(text: string, warn = vi.fn()) {
	vi.stubGlobal("document", { querySelector: () => null });
	try {
		return editorState(
			{
				id: crypto.randomUUID(),
				title: "Meeting",
				text,
				agent: "none",
				version: 1,
				clientID: "a".repeat(64),
				token: "b".repeat(64),
				author: "Owner",
				people: [],
				access: "edit",
			},
			warn,
		);
	} finally {
		vi.unstubAllGlobals();
	}
}

it("accepts 128 edits together and rejects 129 before changing a pending draft", () => {
	const warn = vi.fn();
	const initial = open("ab".repeat(130), warn);
	const changes = Array.from({ length: 129 }, (_, i) => ({ from: 2 * i, insert: " " }));
	const draft = initial.update({ changes: changes.slice(0, 128) }).state;
	expect(pendingEdits(draft)[0]).toHaveLength(128);
	expect(warn).not.toHaveBeenCalled();
	const refused = draft.update({ changes }).state;
	expect(refused.doc.toString()).toBe(draft.doc.toString());
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("128"));
	const next = refused.update({ changes: { from: 0, insert: "Next" } }).state;
	const updates = pendingEdits(next);
	expect(updates).toEqual([pendingEdits(draft)[0], [{ from: 0, to: 0, insert: "Next" }]]);
	const packet = { tab: crypto.randomUUID(), token: "b".repeat(64), version: 1, updates };
	expect(trySchema(DocumentSyncSchema, packet).success).toBe(true);
});

it("rejects a pasted NUL locally and leaves earlier changes ready to sync", () => {
	const warn = vi.fn();
	const draft = open("Page", warn).update({ changes: { from: 4, insert: " one" } }).state;
	const refused = draft.update({ changes: { from: 0, insert: "Title\0\n" } }).state;
	expect(refused.doc.toString()).toBe("Page one");
	expect(pendingEdits(refused)).toEqual([[{ from: 4, to: 4, insert: " one" }]]);
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("null characters"));
	expect(refused.update({ changes: { from: 0, insert: "Title\n" } }).state.doc.toString()).toBe("Title\nPage one");
});

it("declines the whole local change when one cut would split an emoji", () => {
	const initial = open("😀ABCDE");
	const state = initial.update({
		changes: [
			{ from: 0, to: 1 },
			{ from: 4, to: 5 },
		],
	}).state;
	expect(state.doc.toString()).toBe("😀ABCDE");
	expect(pendingEdits(state)).toEqual([]);
	expect(state.update({ changes: { from: 4, to: 5 } }).state.doc.toString()).toBe("😀ABDE");
});

it("sends and undoes a whole emoji when the browser replaces only its differing half", () => {
	const initial = open("😀e\u0301");
	let state = initial.update({ changes: { from: 1, to: 2, insert: "\ude04" }, userEvent: "input.type" }).state;
	expect(state.doc.toString()).toBe("😄e\u0301");
	expect(pendingEdits(state)).toEqual([[{ from: 0, to: 2, insert: "😄" }]]);
	expect(
		undo({
			state,
			dispatch: (tr) => {
				state = tr.state;
			},
		}),
	).toBe(true);
	expect(state.doc.toString()).toBe("😀e\u0301");
	expect(pendingEdits(state)[1]).toEqual([{ from: 0, to: 2, insert: "😀" }]);
});

it("retains an offline edit at the UTF-16 limit and rejects one extra unit without losing it", () => {
	const limit = 2 * 1024 * 1024;
	const warn = vi.fn();
	const initial = open("界".repeat(limit - 2), warn);
	const draft = initial.update({ changes: { from: limit - 2, insert: "😀" } }).state;
	expect(pendingEdits(draft)).toEqual([[{ from: limit - 2, to: limit - 2, insert: "😀" }]]);
	expect(warn).not.toHaveBeenCalled();
	const refused = draft.update({ changes: { from: 20, insert: "é" } }).state;
	expect(refused.doc).toBe(draft.doc);
	expect(pendingEdits(refused)).toEqual(pendingEdits(draft));
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("2,097,152"));
	const freed = refused.update({ changes: { from: limit - 2, to: limit, insert: "!" } }).state;
	const next = freed.update({ changes: { from: 20, insert: "é" } }).state;
	expect(next.doc.sliceString(20, 21)).toBe("é");
	expect(pendingEdits(next)).toHaveLength(3);
});
