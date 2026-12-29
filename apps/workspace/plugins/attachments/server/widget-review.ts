import { applyDelta } from "@tome/kit/delta";
import { parseJson, stringifyJson } from "@tome/kit/json";
import { HttpError } from "@tome/kit/http";
import type { SqliteDatabase } from "@tome/kit/sqlite";
import { widgetReviewText, maxWidgetStateBytes, type WidgetRequest } from "@tome/shared";
import { checkedWidgetSource, authorizeWidget } from "./widget-collaboration.js";
import { readWidgetState, saveWidgetState } from "./widgets.js";

type Inspection = Exclude<WidgetRequest, { name: string }>;
const changed = () => new HttpError(409, "This widget changed. Read the latest state and review again.");

function page(text: string, offset = 0, revision?: number) {
	if (offset >= text.length || /[\udc00-\udfff]/.test(text.charAt(offset)))
		throw new HttpError(400, "Choose an offset from the previous result.");
	let end = Math.min(text.length, offset + 8192);
	if (/[\udc00-\udfff]/.test(text.charAt(end))) end--;
	return widgetReviewText({
		...(revision !== undefined && { revision }),
		offset,
		text: text.slice(offset, end),
		...(end < text.length && { next: end }),
	});
}

function change(json: string, input: string) {
	try {
		const edits = parseJson(input);
		if (!Array.isArray(edits) || !edits.length || edits.length > 64) throw Error();
		const next = stringifyJson(applyDelta(parseJson(json), edits));
		if (Buffer.byteLength(next) > maxWidgetStateBytes) throw Error();
		return { edits, next };
	} catch {
		throw new HttpError(400, "Use 1–64 valid JSON changes and keep the resulting widget within 1 MiB.");
	}
}

export async function prepareReview(db: SqliteDatabase, directory: string, id: string, request: Inspection) {
	if ("read" in request) {
		if (request.read === "display") return { review: request.read, text: "" };
		if (request.read === "source") {
			const { data } = await checkedWidgetSource(db, {}, id, directory);
			return { review: request.read, text: page(data.toString("utf8"), request.offset) };
		}
		const { json, revision } = await readWidgetState(db, id);
		if (
			(request.offset && request.revision === undefined) ||
			(request.revision !== undefined && revision !== request.revision)
		)
			throw changed();
		return { review: request.read, text: page(json, request.offset, revision) };
	}
	const { json, revision } = await readWidgetState(db, id);
	if (request.revision !== revision) throw changed();
	const { edits, next } = change(json, request.edits);
	return {
		review: "changes" as const,
		text: widgetReviewText({ revision, edits }),
		commit: (audience: string, active: () => boolean) =>
			db.transaction(async (tx) => {
				const current = await authorizeWidget(tx, id, {});
				const saved = await readWidgetState(tx, id);
				if (current.audience !== audience || revision !== saved.revision || json !== saved.json || !active())
					throw changed();
				const updated = await saveWidgetState(tx, id, revision, next, json);
				return JSON.stringify({ revision: updated });
			}),
	};
}
