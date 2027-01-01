import type { SqliteDatabase } from "@tome/kit/sqlite";
import type { BoardItem, BoardRegion } from "@tome/shared";
import type { ContextSource } from "../../../src/extensions/agent-extension.js";
import { drawingFrame, markFrame, overlaps, padded } from "../board-geometry.js";
import { picture } from "./board-picture.js";
import { allowed, boardsForAgent, type current } from "./agent-notes.js";
import { readMarks, staleBoard } from "./board-store.js";

function markPage(items: BoardItem[], start: number, mention: boolean) {
	let remaining = mention ? 4000 : 24000;
	const selected: BoardItem[] = [];
	for (const mark of items.slice(start)) {
		remaining -= JSON.stringify(mark).length;
		if (selected.length === 50 || (remaining < 0 && (selected.length || mention))) break;
		selected.push(mark);
	}
	const nextStart = start + selected.length;
	return { items: selected, total: items.length, ...(nextStart < items.length && { nextStart }) };
}

type BoardRead = { id: string; version?: number; start?: number; region?: BoardRegion; picture?: boolean };
export async function readDrawing(
	sqlite: SqliteDatabase,
	scope: Awaited<ReturnType<typeof current>>,
	input: BoardRead,
	signal: AbortSignal,
	mention = false,
) {
	const { id, start = 0, region: area } = input;
	const inspect = sqlite.readTransaction?.bind(sqlite) ?? sqlite.transaction.bind(sqlite);
	const { doc, marks } = await inspect(async (tx) => {
		const doc = await allowed(tx, scope, id, "board");
		if ((start || input.version !== undefined) && input.version !== doc.version) throw staleBoard();
		return { doc, marks: await readMarks(tx, id) };
	});
	const region = area ?? padded(drawingFrame(marks), 32);
	const selected = area ? marks.filter((m) => m.shape && overlaps(area, markFrame(m.shape))) : marks;
	const preview = (input.picture ?? !start) ? await picture(selected, region, signal) : undefined;
	const description = {
		id,
		title: doc.title,
		version: doc.version,
		access: doc.agent,
		region,
		...markPage(selected, start, mention),
		...(preview?.omitted && { omittedFromPicture: preview.omitted }),
	};
	return { description, png: preview?.png };
}

export function boardSource(sqlite: SqliteDatabase): ContextSource {
	return {
		tool: "read_board",
		async list({ channelId }) {
			const boards = await sqlite.all<{ id: string; title: string; version: number }>(
				`SELECT d.id,d.title,d.version ${boardsForAgent} ORDER BY d.updated_at DESC,d.id LIMIT 32`,
				channelId,
			);
			return boards.map(({ id, title, version }) => ({
				id,
				name: title,
				revision: String(version),
				includesImage: true,
			}));
		},
		async read({ channelId, signal }, { id, revision }) {
			const { description, png } = await readDrawing(
				sqlite,
				{ channel: channelId, author: "tome", helper: undefined },
				{ id, version: Number(revision) },
				signal,
				true,
			);
			if (!png) return;
			return {
				id,
				name: description.title,
				revision: String(description.version),
				includesImage: true,
				text: JSON.stringify(description),
				image: { data: png, mimeType: "image/png" },
			};
		},
	};
}
