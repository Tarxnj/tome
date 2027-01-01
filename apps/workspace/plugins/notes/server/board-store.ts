import { randomUUID } from "node:crypto";
import { HttpError } from "@tome/kit/http";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import {
	boardBatchLimit,
	boardItemLimit,
	boardTextLimit,
	type BoardChange,
	type BoardItem,
	type BoardShape,
} from "@tome/shared";
import { checkText, type StoredDocument } from "./documents.js";

export const boardWindow = 256;
export function staleBoard() {
	return new HttpError(409, "The drawing or its access changed. Review the current board and try again.");
}

export async function readMarks(tx: SqliteExecutor, document: string, after?: number): Promise<BoardItem[]> {
	const rows = await tx.all<{ id: string; ordinal: number; version: number; shape: string | null; by_agent: number }>(
		`SELECT id,ordinal,version,shape,by_agent FROM tome_app_board_items WHERE document=? AND ${after === undefined ? "shape IS NOT NULL" : "version>?"} ORDER BY ordinal`,
		document,
		...(after === undefined ? [] : [after]),
	);
	return rows.map(({ id, ordinal, version, shape, by_agent }) => ({
		id,
		order: ordinal,
		version,
		...(by_agent === 1 && { byAgent: true as const }),
		...(shape !== null && { shape: JSON.parse(shape) as BoardShape }),
	}));
}

interface Dimensions {
	points: number;
	letters: number;
}
function dimensions(shape: BoardShape | undefined): Dimensions {
	if (shape?.type === "text") {
		checkText(shape.text);
		return { letters: shape.text.length, points: 0 };
	}
	return { letters: 0, points: shape?.type === "pen" ? shape.points.length : 0 };
}

// Compare each mark, not the whole board. Independent strokes can arrive from the same base revision.
async function applyMarks(tx: SqliteExecutor, doc: StoredDocument, changes: BoardChange[], source: "person" | "tome") {
	const ids = changes.map((change) => change.id);
	if (!ids.length || ids.length > boardBatchLimit || new Set(ids).size !== ids.length)
		throw new HttpError(400, "Change each mark once per batch.");
	const old = await tx.all<Dimensions & { id: string; version: number; visible: number }>(
		"SELECT id,version,shape IS NOT NULL AS visible,points,letters FROM tome_app_board_items WHERE document=? AND id IN (SELECT value FROM json_each(?))",
		doc.id,
		JSON.stringify(ids),
	);
	const existing = new Map(old.map((row) => [row.id, row]));
	const total = await tx.get<Dimensions & { marks: number }>(
		"SELECT count(*) AS marks,total(points) AS points,total(letters) AS letters FROM tome_app_board_items WHERE document=? AND shape IS NOT NULL",
		doc.id,
	);
	if (!total) throw new Error("Could not count board items.");
	const entries = changes.map(({ id, version, shape }) => {
		const was = existing.get(id);
		if (version !== (was?.version ?? 0) || (!shape && !was?.visible)) throw staleBoard();
		const { points, letters } = dimensions(shape);
		total.points += points - (was?.points ?? 0);
		total.letters += letters - (was?.letters ?? 0);
		total.marks += Number(shape !== undefined) - (was?.visible ?? 0);
		return { id, shape: shape ? JSON.stringify(shape) : null, points, letters };
	});
	if (total.marks > boardItemLimit || total.points > 200_000 || total.letters > boardTextLimit)
		throw new HttpError(413, "The board is full. Erase some marks or start another board.");
	for (const { id, shape, points, letters } of entries) {
		await tx.run(
			`INSERT INTO tome_app_board_items(document,id,version,shape,points,letters,by_agent) VALUES(?,?,?,?,?,?,?)
  ON CONFLICT(document,id) DO UPDATE SET version=excluded.version,shape=excluded.shape,points=excluded.points,letters=excluded.letters,by_agent=excluded.by_agent`,
			doc.id,
			id,
			doc.version + 1,
			shape,
			points,
			letters,
			source === "tome" ? 1 : 0,
		);
	}
}

// A deletion keeps only its order and revision. Clear also invalidates every pending edit.
export async function changeBoard(
	tx: SqliteExecutor,
	doc: StoredDocument,
	author: string,
	source: "person" | "tome",
	changes: BoardChange[] | "clear",
) {
	if (changes === "clear") {
		await tx.run("DELETE FROM tome_app_board_items WHERE document=?", doc.id);
		await tx.run("DELETE FROM tome_app_board_receipts WHERE document=?", doc.id);
		doc.token = randomUUID();
	} else {
		await applyMarks(tx, doc, changes, source);
	}
	doc.version++;
	doc.author = author;
	await tx.run(
		"UPDATE tome_app_documents SET version=?,token=?,author=?,updated_at=? WHERE id=?",
		doc.version,
		doc.token,
		author,
		Date.now(),
		doc.id,
	);
	if (doc.version > boardWindow) {
		const cutoff = doc.version - boardWindow;
		await tx.run(
			"DELETE FROM tome_app_board_items WHERE document=? AND shape IS NULL AND version<=?",
			doc.id,
			cutoff,
		);
		await tx.run("DELETE FROM tome_app_board_receipts WHERE document=? AND version<=?", doc.id, cutoff);
	}
}
