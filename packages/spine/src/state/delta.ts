import { copyJson, isJsonValue, jsonEqual, type JsonValue, type JsonObject } from "../json.ts";

type Path = (string | number)[];
export type JsonEdit =
	["set", Path, JsonValue] | ["remove", Path] | ["splice", Path, number, number, JsonValue[] | string];

export interface JsonDiffOptions {
	/** Send string replacements as splices when both endpoints support UTF-16 offsets. */
	text?: boolean;
}

// Compare non-overlapping chunks with the native string comparison. A mismatch
// narrows the search to that chunk, while a match skips it entirely.
function sharedLength(a: string, b: string, limit: number, edge: "start" | "end") {
	let same = 0;
	while (same < limit) {
		const size = Math.ceil((limit - same) / 2);
		const left = edge === "start" ? same : a.length - same - size;
		const right = edge === "start" ? same : b.length - same - size;
		if (a.slice(left, left + size) === b.slice(right, right + size)) same += size;
		else limit = same + size - 1;
	}
	return same;
}

function textChanges(before: string, after: string, path: Path): JsonEdit[] {
	const limit = Math.min(before.length, after.length);
	let start = sharedLength(before, after, limit, "start");
	let tail = sharedLength(before, after, limit - start, "end");
	// Keep a changed character's two UTF-16 code units together on the wire.
	if (start && /[\uD800-\uDBFF]/.test(after.charAt(start - 1))) start--;
	if (tail && /[\uDC00-\uDFFF]/.test(after.charAt(after.length - tail))) tail--;
	const removed = before.length - start - tail;
	// A splice adds the longer operation name, two commas and two offsets to a set.
	if (start + tail > 5 + String(start).length + String(removed).length)
		return [["splice", path, start, removed, after.slice(start, after.length - tail)]];
	// A bounded log can drop old text and append new text in the same update.
	// Look for one half-window still present, then verify the entire overlap.
	if (limit > 0 && before.charAt(0) !== after.charAt(0)) {
		const drop = before.indexOf(after.slice(0, Math.ceil(limit / 2)), 1);
		const overlap = before.length - drop;
		if (
			drop > 0 &&
			overlap < after.length &&
			after.slice(0, overlap) === before.slice(drop) &&
			overlap > JSON.stringify(["splice", path, 0, drop, ""]).length + 5 + String(overlap).length + 1
		) {
			return [
				["splice", path, 0, drop, ""],
				["splice", path, overlap, 0, after.slice(overlap)],
			];
		}
	}
	return [["set", path, after]];
}

function record(value: JsonValue): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Compute edits against an exact JSON base. Object keys and array indexes stay distinct on the wire. */
export function diffJson(before: unknown, after: unknown, options: JsonDiffOptions = {}): JsonEdit[] {
	if (!isJsonValue(before) || !isJsonValue(after)) throw new TypeError("Expected strict JSON.");
	const edits: JsonEdit[] = [];
	function visit(a: JsonValue, b: JsonValue, path: Path) {
		if (a === b) return;
		if (options.text && typeof a === "string" && typeof b === "string") {
			edits.push(...textChanges(a, b, path));
		} else if (Array.isArray(a) && Array.isArray(b)) {
			if (a.length === b.length) {
				for (const [i, old] of a.entries()) {
					const value: JsonValue | undefined = b[i];
					if (value !== undefined) visit(old, value, [...path, i]);
				}
				return;
			}
			let from = 0;
			while (from < a.length && from < b.length && jsonEqual(a[from], b[from])) from++;
			let end = a.length,
				until = b.length;
			while (end > from && until > from && jsonEqual(a[end - 1], b[until - 1])) {
				end--;
				until--;
			}
			edits.push(["splice", path, from, end - from, structuredClone(b.slice(from, until))]);
		} else if (record(a) && record(b)) {
			for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) edits.push(["remove", [...path, k]]);
			for (const [k, v] of Object.entries(b)) {
				const old = a[k];
				if (Object.hasOwn(a, k) && old !== undefined) visit(old, v, [...path, k]);
				else edits.push(["set", [...path, k], structuredClone(v)]);
			}
		} else edits.push(["set", path, structuredClone(b)]);
	}
	visit(before, after, []);
	return edits;
}
function invalid(): never {
	throw new TypeError("Invalid JSON edit or base.");
}
function at(value: JsonValue, key: JsonValue | undefined): JsonValue {
	if (Array.isArray(value) && typeof key === "number" && Number.isSafeInteger(key))
		return value[key] === undefined ? invalid() : value[key];
	if (record(value) && typeof key === "string" && Object.hasOwn(value, key)) {
		const item = value[key];
		if (item !== undefined) return item;
	}
	return invalid();
}

/** Apply a complete wire batch to a private copy. Reject invalid paths, sparse writes and out-of-range splices. */
export function applyDelta(base: unknown, edits: unknown): JsonValue {
	let root = copyJson(base);
	const batch = copyJson(edits);
	if (!Array.isArray(batch)) return invalid();
	for (const edit of batch) {
		if (!Array.isArray(edit)) return invalid();
		const [op, path, value, count, items] = edit;
		if (!Array.isArray(path)) return invalid();
		let target = root;
		for (let i = 0; i < path.length - 1; i++) target = at(target, path[i]);
		const key = path.at(-1);
		if (
			op === "remove" &&
			edit.length === 2 &&
			record(target) &&
			typeof key === "string" &&
			Object.hasOwn(target, key)
		) {
			delete target[key];
			continue;
		}
		let replacement: JsonValue;
		if (op === "set" && edit.length === 3 && value !== undefined) replacement = value;
		else if (
			op === "splice" &&
			edit.length === 5 &&
			typeof value === "number" &&
			Number.isSafeInteger(value) &&
			value >= 0 &&
			typeof count === "number" &&
			Number.isSafeInteger(count) &&
			count >= 0
		) {
			const current = path.length ? at(target, key) : target;
			if (typeof current === "string" && typeof items === "string" && value + count <= current.length) {
				replacement = current.slice(0, value) + items + current.slice(value + count);
			} else if (Array.isArray(current) && Array.isArray(items) && value + count <= current.length) {
				const suffix = current.slice(value + count);
				current.length = value;
				for (const item of items) current.push(item);
				for (const item of suffix) current.push(item);
				continue;
			} else return invalid();
		} else return invalid();
		if (!path.length) root = replacement;
		else if (Array.isArray(target) && typeof key === "number") {
			at(target, key);
			target[key] = replacement;
		} else if (record(target) && typeof key === "string") {
			Object.defineProperty(target, key, {
				value: replacement,
				enumerable: true,
				writable: true,
				configurable: true,
			});
		} else return invalid();
	}
	return root;
}
