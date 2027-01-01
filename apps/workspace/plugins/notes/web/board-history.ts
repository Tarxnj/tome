import {
	boardItemLimit,
	boardTextLimit,
	type BoardBatch,
	type BoardChange,
	type BoardFrame,
	type BoardItem,
	type BoardShape,
} from "@tome/shared";

interface Mark {
	id: string;
	shape?: BoardShape;
}
type Move = { batch: BoardBatch; mode: "change" | "undo" | "redo" };
type Snapshot = Pick<BoardFrame, "version" | "token"> & { batch?: BoardBatch };

function record(history: Mark[][], inverse: Mark[]) {
	history.push(inverse);
	// Keep even a large erase reversible. Evict whole older gestures when they exceed the budget.
	let marks = 0,
		points = 0,
		letters = 0;
	for (const [newer, step] of history.toReversed().entries()) {
		for (const { shape } of step) {
			marks++;
			if (shape?.type === "pen") points += shape.points.length;
			if (shape?.type === "text") letters += shape.text.length;
		}
		if (newer >= 100 || marks > boardItemLimit || points > 65_536 || letters > boardTextLimit) {
			history.splice(0, history.length - Math.max(1, newer));
			break;
		}
	}
}

function stackWithoutConflicts(history: Mark[][], ids: ReadonlySet<string>) {
	// A multi-mark edit is indivisible. Discard older dependencies too.
	const invalid = new Set(ids);
	for (let i = history.length - 1; i >= 0; i--) {
		const step = history[i];
		if (step?.some(({ id }) => invalid.has(id))) {
			history.splice(i, 1);
			for (const m of step) invalid.add(m.id);
		}
	}
}

export function createDrawing() {
	let frame: BoardFrame | undefined;
	let confirmed = new Map<string, BoardItem>();
	let pending: Move[] = [];
	const undo: Mark[][] = [],
		redo: Mark[][] = [];
	let warning = false;
	let visible: BoardItem[] | undefined;

	function next(): Snapshot | undefined {
		if (!frame) return;
		const batch = pending[0]?.batch;
		return { version: frame.version, token: frame.token, ...(batch && { batch }) };
	}
	function items() {
		if (visible) return visible;
		const all = new Map(confirmed);
		for (const { batch } of pending) {
			if ("clear" in batch) all.clear();
			else
				for (const change of batch.changes) {
					all.set(change.id, { ...change, order: all.get(change.id)?.order ?? Number.MAX_SAFE_INTEGER });
				}
		}
		visible = [...all.values()].filter((item) => item.shape).sort((a, b) => a.order - b.order);
		return visible;
	}
	function remember(move: Move, revision: number) {
		if ("clear" in move.batch) return;
		const inverse = move.batch.changes.map(({ id }) => {
			const shape = confirmed.get(id)?.shape;
			return { id, ...(shape && { shape }) };
		});
		if (move.mode === "change") redo.length = 0;
		record(move.mode === "undo" ? redo : undo, inverse);
		const written = new Set(inverse.map((mark) => mark.id));
		for (const { batch } of pending) {
			if ("changes" in batch) for (const mark of batch.changes) if (written.has(mark.id)) mark.version = revision;
		}
	}
	function cancel() {
		warning = true;
		pending.length = undo.length = redo.length = 0;
		visible = undefined;
	}
	function invalidate(external: Set<string>) {
		// Once a batch fails, its dependent strokes must not be based on a different drawing.
		pending = pending.filter(({ batch }) => {
			if ("changes" in batch && !batch.changes.some((m) => external.has(m.id))) return true;
			if ("changes" in batch) for (const mark of batch.changes) external.add(mark.id);
			warning = true;
			visible = undefined;
			return false;
		});
		stackWithoutConflicts(undo, external);
		stackWithoutConflicts(redo, external);
	}
	function receive(update: BoardFrame) {
		const move = update.committed !== undefined ? pending.shift() : undefined;
		if (move && update.committed !== undefined) remember(move, update.committed);
		if (update.reset) {
			if (pending.length) cancel();
			confirmed = new Map();
			undo.length = redo.length = 0;
		}
		const external = new Set<string>();
		for (const item of update.items) {
			confirmed.set(item.id, item);
			if (item.version !== update.committed) external.add(item.id);
		}
		if (external.size) invalidate(external);
		// Discard tombstones once they can no longer be the basis of an undo.
		if (update.version !== frame?.version) {
			const retained = new Set([...undo, ...redo].flat().map((m) => m.id));
			for (const [id, item] of confirmed) if (!item.shape && !retained.has(id)) confirmed.delete(id);
		}
		if (update.reset || update.items.length || move) visible = undefined;
		frame = update;
	}
	function writable() {
		return frame?.access === "edit" && pending.length < 100 && !(pending[0] && "clear" in pending[0].batch);
	}
	function enqueue(changes: BoardChange[], mode: Move["mode"] = "change") {
		if (!writable() || !changes.length) return;
		if (changes.some((c) => (confirmed.get(c.id)?.version ?? 0) !== c.version)) {
			warning = true;
			return;
		}
		pending.push({ mode, batch: { id: crypto.randomUUID(), changes: changes.map((c) => ({ ...c })) } });
		warning = false;
		visible = undefined;
	}
	function replay(mode: "undo" | "redo") {
		if (!writable() || pending.length) return;
		const step = (mode === "undo" ? undo : redo).pop();
		if (step)
			enqueue(
				step.map((m) => ({ ...m, version: confirmed.get(m.id)?.version ?? 0 })),
				mode,
			);
	}
	return {
		receive,
		next,
		reject(conflict: boolean) {
			const batch = pending[0]?.batch;
			if (conflict && batch && "changes" in batch) invalidate(new Set(batch.changes.map((m) => m.id)));
			else cancel();
		},
		change: (changes: BoardChange[]) => enqueue(changes),
		undo: () => replay("undo"),
		redo: () => replay("redo"),
		clear() {
			if (!writable() || pending.length) return;
			pending.push({ mode: "change", batch: { id: crypto.randomUUID(), clear: true } });
			visible = undefined;
			warning = false;
		},
		view() {
			const saved = writable() && !pending.length;
			return {
				frame,
				items: items(),
				pending: !!pending.length,
				warning,
				writable: writable(),
				canUndo: saved && !!undo.length,
				canRedo: saved && !!redo.length,
			};
		},
	};
}
