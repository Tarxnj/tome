import { cloneJson, copyJson, isJsonValue, jsonEqual, type JsonValue, type JsonObject } from "../json.ts";

type Path = (string | number)[];
export type JsonEdit =
	["set", Path, JsonValue] | ["remove", Path] | ["splice", Path, number, number, JsonValue[] | string];
export type CompactJsonEdit = JsonEdit | ["order", Path, number, number[]];

export interface JsonDiffOptions {
	/** Send string replacements as splices when both endpoints support UTF-16 offsets. */
	text?: boolean;
	/** Both endpoints accept permutations and reuse of a previous path prefix. */
	compact?: boolean;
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

function setField(record: JsonObject, key: string, value: JsonValue) {
	Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
}

function record(value: JsonValue | undefined): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Keep one link per descent. Only changed leaves need an allocated wire path.
type Trail = { key: string | number; parent: Trail | null };
function pathFor(trail: Trail | null): Path {
	const keys: Path = [];
	for (let link = trail; link; link = link.parent) keys.push(link.key);
	return keys.reverse();
}
interface Visit {
	before: JsonValue | undefined;
	after: JsonValue;
	trail: Trail | null;
}
function rowKey(value: JsonValue | undefined) {
	return record(value) && (typeof value.id === "string" || typeof value.id === "number") ? value.id : value;
}

// Keys are hints only. Verify each complete row before omitting its contents.
function movement(before: JsonValue[], after: JsonValue[]) {
	let start = 0;
	while (start < before.length && rowKey(before[start]) === rowKey(after[start])) start++;
	if (start === before.length) return;
	let end = before.length;
	while (end > start && rowKey(before[end - 1]) === rowKey(after[end - 1])) end--;
	if (end - start < 2) return;
	const positions = new Map<ReturnType<typeof rowKey>, number[]>();
	for (let i = end - 1; i >= start; i--) {
		const key = rowKey(at(before, i));
		const slots = positions.get(key);
		if (slots) slots.push(i);
		else positions.set(key, [i]);
	}
	const order: number[] = [];
	for (const [i, row] of after.entries()) {
		const moving = i >= start && i < end;
		const index = moving ? positions.get(rowKey(row))?.pop() : i;
		if (index === undefined || !jsonEqual(before[index], row)) return;
		if (moving) order.push(index - start);
	}
	return { start, order };
}

function packPaths(edits: CompactJsonEdit[]) {
	let previous: Path = [];
	for (const edit of edits) {
		const path = edit[1];
		let keep = 0;
		while (keep < path.length && previous[keep] === path[keep]) keep++;
		// A negative first index cannot be an array offset. Reuse that many components of the last full path.
		if (keep > 1 || (keep === 1 && typeof path[0] === "string")) {
			const short = path.slice(keep - 1);
			short[0] = -keep;
			edit[1] = short;
		}
		previous = path;
	}
}

/** Compute edits against an exact JSON base. Object keys and array indexes stay distinct on the wire. */
export function diffJson(before: unknown, after: unknown, options?: JsonDiffOptions & { compact?: false }): JsonEdit[];
export function diffJson(before: unknown, after: unknown, options?: JsonDiffOptions): CompactJsonEdit[];
export function diffJson(before: unknown, after: unknown, options: JsonDiffOptions = {}): CompactJsonEdit[] {
	if (!isJsonValue(before) || !isJsonValue(after)) throw new TypeError("Expected strict JSON.");
	const edits: CompactJsonEdit[] = [];
	const pending: Visit[] = [{ before, after, trail: null }];
	for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
		const { before: a, after: b, trail } = current;
		if (a === b) continue;
		if (options.text && typeof a === "string" && typeof b === "string") {
			edits.push(...textChanges(a, b, pathFor(trail)));
		} else if (Array.isArray(a) && Array.isArray(b)) {
			if (a.length === b.length) {
				const move = options.compact && a.length > 1 && movement(a, b);
				if (move) {
					edits.push(["order", pathFor(trail), move.start, move.order]);
					continue;
				}
				for (let i = b.length - 1; i >= 0; i--) {
					const next = at(b, i);
					if (a[i] !== next) pending.push({ before: a[i], after: next, trail: { key: i, parent: trail } });
				}
				continue;
			}
			let from = 0;
			while (from < a.length && from < b.length && jsonEqual(a[from], b[from])) from++;
			let end = a.length,
				until = b.length;
			while (end > from && until > from && jsonEqual(a[end - 1], b[until - 1])) {
				end--;
				until--;
			}
			edits.push(["splice", pathFor(trail), from, end - from, cloneJson(b.slice(from, until))]);
		} else if (record(a) && record(b)) {
			for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) edits.push(["remove", [...pathFor(trail), k]]);
			for (const [key, value] of Object.entries(b).reverse()) {
				const old = Object.hasOwn(a, key) ? a[key] : undefined;
				if (old !== value) pending.push({ before: old, after: value, trail: { key, parent: trail } });
			}
		} else edits.push(["set", pathFor(trail), copyJson(b)]);
	}
	if (options.compact) packPaths(edits);
	return edits;
}
function invalid(): never {
	throw new TypeError("Invalid JSON edit or base.");
}
function at(value: JsonValue, key: JsonValue | undefined): JsonValue {
	if (Array.isArray(value) && typeof key === "number" && Number.isSafeInteger(key))
		return value[key] === undefined ? invalid() : value[key];
	if (record(value) && typeof key === "string") {
		const item = Object.hasOwn(value, key) ? value[key] : undefined;
		if (item !== undefined) return item;
	}
	return invalid();
}

export type JsonSnapshot =
	Exclude<JsonValue, object> | readonly JsonSnapshot[] | { readonly [key: string]: JsonSnapshot };

// Only reuse containers we validated and froze ourselves. A caller can freeze a root with mutable children.
const snapshots = new WeakSet<object>();
function sealed(value: unknown): value is JsonObject | JsonValue[] {
	return typeof value === "object" && value !== null && snapshots.has(value);
}
function seal(value: JsonValue) {
	const pending = [value];
	while (pending.length) {
		const next = pending.pop();
		if (!next || typeof next !== "object" || snapshots.has(next)) continue;
		Object.freeze(next);
		snapshots.add(next);
		for (const child of Array.isArray(next) ? next : Object.values(next)) {
			if (child && typeof child === "object" && !snapshots.has(child)) pending.push(child);
		}
	}
}
function editable(node: JsonValue) {
	if (!sealed(node)) return node;
	return Array.isArray(node) ? [...node] : { ...node };
}
function put(target: JsonValue, key: JsonValue | undefined, value: JsonValue) {
	if (Array.isArray(target) && typeof key === "number") {
		at(target, key);
		target[key] = value;
	} else if (record(target) && typeof key === "string") setField(target, key, value);
	else invalid();
}

function expandPath(path: JsonValue | undefined, previous: JsonValue[]) {
	if (!Array.isArray(path)) return invalid();
	const head = path[0];
	if (typeof head !== "number" || head >= 0) return path;
	const keep = -head;
	if (!Number.isSafeInteger(keep) || keep > previous.length) return invalid();
	const expanded = previous.slice(0, keep);
	for (let i = 1; i < path.length; i++) expanded.push(at(path, i));
	return expanded;
}

function reorder(current: JsonValue, start: number, order: JsonValue[]) {
	if (!Array.isArray(current) || !Number.isSafeInteger(start) || start < 0 || start + order.length > current.length)
		return invalid();
	const seen = new Set<number>();
	const result = current.slice();
	for (const [index, offset] of order.entries()) {
		if (
			typeof offset !== "number" ||
			!Number.isSafeInteger(offset) ||
			offset < 0 ||
			offset >= order.length ||
			seen.has(offset)
		)
			return invalid();
		seen.add(offset);
		result[start + index] = at(current, start + offset);
	}
	return result;
}

/** Apply a complete wire batch to a private copy. Reject invalid paths, sparse writes and out-of-range splices. */
export function applyDelta(base: unknown, edits: unknown): JsonValue;
/** Freeze the result and retain unchanged branches of a previous immutable result. */
export function applyDelta(base: unknown, edits: unknown, options: { immutable: boolean }): JsonSnapshot;
export function applyDelta(base: unknown, edits: unknown, options?: { immutable: boolean }): JsonValue {
	const batch = copyJson(edits);
	if (!Array.isArray(batch)) return invalid();
	let root = options?.immutable && sealed(base) ? base : copyJson(base);
	let path: JsonValue[] = [];
	for (const edit of batch) {
		if (!Array.isArray(edit)) return invalid();
		const [op, targetPath, value, count, items] = edit;
		path = expandPath(targetPath, path);
		if (path.length) root = editable(root);
		let target = root;
		for (let i = 0; i < path.length - 1; i++) {
			const child = at(target, path[i]);
			const next = editable(child);
			if (child !== next) put(target, path[i], next);
			target = next;
		}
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
		else if (op === "order" && edit.length === 4 && typeof value === "number" && Array.isArray(count)) {
			replacement = reorder(path.length ? at(target, key) : target, value, count);
		} else if (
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
				const list = sealed(current) ? current.slice(0, value) : current;
				const suffix = current.slice(value + count);
				list.length = value;
				for (const item of items) list.push(item);
				for (const item of suffix) list.push(item);
				replacement = list;
			} else return invalid();
		} else return invalid();
		if (!path.length) root = replacement;
		else put(target, key, replacement);
	}
	if (options?.immutable) seal(root);
	return root;
}

type Field = JsonValue | undefined;
function field(record: JsonObject, key: string) {
	return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Combine independent edits to a shared JSON value. Arrays are atomic.
 * Returns undefined on overlap. Use coalesce for idempotent edits that can agree on the same value.
 */
export function mergeJson(
	base: unknown,
	proposed: unknown,
	stored: unknown,
	{ overlap = "reject" }: { overlap?: "reject" | "coalesce" } = {},
): JsonValue | undefined {
	const conflict = Symbol();
	const records: [JsonObject, JsonObject, JsonObject][] = [];
	function combine(before: Field, local: Field, remote: Field): Field | typeof conflict {
		if (record(before) && record(local) && record(remote)) {
			records.push([before, local, remote]);
			return local;
		}
		if (jsonEqual(before, local)) return remote;
		if (jsonEqual(before, remote) || (overlap === "coalesce" && jsonEqual(local, remote))) return local;
		return conflict;
	}
	const root = combine(copyJson(base), copyJson(proposed), copyJson(stored));
	if (root === conflict) return undefined;
	for (const [before, local, remote] of records) {
		// Fields unique to the proposal are already in the detached output.
		for (const key of new Set([...Object.keys(before), ...Object.keys(remote)])) {
			const merged = combine(field(before, key), field(local, key), field(remote, key));
			if (merged === conflict) return undefined;
			if (merged === undefined) delete local[key];
			else setField(local, key, merged);
		}
	}
	return root;
}
