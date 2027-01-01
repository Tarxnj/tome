import { expect, it } from "vitest";
import type { BoardFrame, BoardItem, BoardShape } from "@tome/shared";
import { createDrawing } from "../web/board-history.js";

const text = (text: string): BoardShape => ({ type: "text", text, x: 150, y: 170 });
const a = { id: "first", order: 1, version: 1, shape: text("A") };
const b = { id: "second", order: 2, version: 2, shape: text("B") };
function frame(version: number, items: BoardItem[], committed?: number): BoardFrame {
	return {
		id: "design",
		version,
		items,
		token: "ticket",
		title: "Design",
		agent: "none",
		clientID: "me",
		reset: version === 0,
		access: "edit",
		people: [],
		...(committed && { committed }),
	};
}
it("sends one batch at a time and stamps a queued revision only when its own update was accepted", () => {
	const board = createDrawing();
	board.receive(frame(0, []));
	board.change([{ id: a.id, version: 0, shape: a.shape }]);
	board.change([{ id: a.id, version: 0, shape: text("Updated") }]);
	expect(board.view().items[0]?.shape).toEqual(text("Updated"));
	const one = board.next();
	expect(board.next()).toEqual(one);
	board.receive(frame(2, [a, b], 1));
	expect(board.next()).toMatchObject({
		version: 2,
		batch: { changes: [{ id: a.id, version: 1, shape: text("Updated") }] },
	});
	board.receive(frame(3, [{ ...a, version: 3, shape: text("Updated") }], 3));
	board.undo();
	expect(board.next()).toMatchObject({ batch: { changes: [{ id: a.id, version: 3, shape: a.shape }] } });
	board.receive(frame(4, [{ ...a, version: 4 }], 4));
	board.undo();
	expect(board.view().items).toEqual([b]);
	board.receive(frame(5, [{ id: a.id, version: 5, order: 1 }], 5));
	board.redo();
	expect(board.next()).toMatchObject({ batch: { changes: [{ id: a.id, version: 5, shape: a.shape }] } });
	board.receive(frame(6, [{ ...a, version: 6 }], 6));
	expect(board.view().items.map((m) => m.id)).toEqual([a.id, b.id]);
	board.receive(frame(7, [{ ...a, version: 7, shape: text("Someone else") }]));
	expect(board.view()).toMatchObject({ canUndo: false, canRedo: false });
});

it("preserves a queued independent stroke if an earlier shape was changed by someone else", () => {
	const drawing = createDrawing();
	drawing.receive({ ...frame(1, [a]), reset: true });
	drawing.change([{ id: a.id, version: 1, shape: text("Conflicting") }]);
	drawing.change([{ id: b.id, version: 0, shape: b.shape }]);
	drawing.receive(frame(2, [{ ...a, version: 2, shape: text("Other person") }]));
	expect(drawing.view()).toMatchObject({
		warning: true,
		pending: true,
		items: [{ id: a.id, shape: text("Other person") }, { id: b.id }],
	});
	expect(drawing.next()).toMatchObject({ version: 2, batch: { changes: [{ id: b.id }] } });
	drawing.receive(frame(3, [{ ...b, version: 3 }], 3));
	drawing.change([{ id: a.id, version: 1, shape: text("Still stale") }]);
	expect(drawing.view()).toMatchObject({ warning: true, pending: false, canUndo: true });
});

it("drops just the conflicting edit and subsequent dependent batches on a server rejection", () => {
	const drawing = createDrawing();
	drawing.receive({ ...frame(2, [a, b]), reset: true });
	const c = { id: "third", version: 0, shape: text("C") };
	drawing.change([{ ...a, shape: text("Mine") }]);
	drawing.change([a, b]);
	drawing.change([b]);
	drawing.change([c]);
	drawing.reject(true);
	expect(drawing.next()?.batch).toMatchObject({ changes: [c] });
	drawing.reject(false);
	expect(drawing.view()).toMatchObject({ items: [a, b], pending: false, warning: true });
	drawing.clear();
	drawing.reject(true);
	expect(drawing.view().items).toEqual([a, b]);
});

it("never replays a pending edit over another writer, a changed audience or a clear", () => {
	const board = createDrawing();
	board.receive({ ...frame(1, [a]), reset: true });
	board.change([{ id: a.id, version: 1, shape: text("Mine") }]);
	const edited = { ...a, version: 2, shape: text("Theirs") };
	board.receive(frame(2, [edited]));
	expect(board.view()).toMatchObject({ items: [edited], pending: false, warning: true });
	expect(board.next()).not.toHaveProperty("batch");
	board.change([{ id: b.id, version: 0, shape: b.shape }]);
	board.receive({ ...frame(3, []), reset: true, token: "other" });
	expect(board.view()).toMatchObject({ items: [], canUndo: false, pending: false, warning: true });
	board.clear();
	expect(board.next()).toMatchObject({ version: 3, batch: { clear: true } });
	board.receive({ ...frame(4, [], 4), reset: true, token: "rotate" });
	expect(board.view()).toMatchObject({ pending: false, warning: false, canUndo: false, canRedo: false });
});

it.each([
	["a single label", [text("Title")], 100],
	["a long stroke", [stroke()], 16],
	["a page of labels", Array.from({ length: 200 }, () => text("x".repeat(2000))), 1],
	["many small marks", Array.from({ length: 500 }, () => text("a")), 10],
] as const)("limits undo history by drawing data for %s", (_, shapes, limit) => {
	const drawing = createDrawing();
	let revision = 1;
	const entries = (version: number) => shapes.map((shape, order) => ({ shape, order, id: String(order), version }));
	drawing.receive({ ...frame(revision, entries(revision)), reset: true });
	for (let i = 0; i <= limit; i++) {
		drawing.change(entries(revision));
		revision++;
		drawing.receive(frame(revision, entries(revision), revision));
	}
	for (let i = 0; i < limit; i++) {
		expect(drawing.view().canUndo).toBe(true);
		drawing.undo();
		revision++;
		drawing.receive(frame(revision, entries(revision), revision));
	}
	expect(drawing.view()).toMatchObject({ canUndo: false, canRedo: true });
});

function stroke(): BoardShape {
	return { type: "pen", points: Array.from({ length: 4096 }, (_, i) => [0, i]) };
}

it("keeps an oversized erase undoable as one gesture", () => {
	const marks = Array.from({ length: 20 }, (_, order) => ({ id: String(order), version: 1, shape: stroke(), order }));
	const drawing = createDrawing();
	drawing.receive({ ...frame(1, marks), reset: true });
	drawing.change(marks.map(({ id, version }) => ({ id, version })));
	drawing.receive(
		frame(
			2,
			marks.map(({ id, order }) => ({ id, version: 2, order })),
			2,
		),
	);
	expect(drawing.view().items).toEqual([]);
	drawing.undo();
	expect(drawing.view().items).toHaveLength(marks.length);
});
