import { copyJson, isRecord, type JsonValue } from "../json.ts";
import { applyDelta, diffJson, type CompactJsonEdit, type JsonDiffOptions, type JsonSnapshot } from "../state/delta.ts";

export type LiveFrame =
	| { kind: "snapshot"; token: string; value: JsonValue }
	| { kind: "delta"; token: string; base: string; edits: CompactJsonEdit[] };

export interface LivePublisher {
	/** Supply only the current authorized projection. Scope identifies the caller, resource and view. */
	frame(scope: string, value: unknown, after?: string, options?: JsonDiffOptions): LiveFrame;
	clear(scope?: string): void;
}

export interface LiveBase {
	token: string;
	value: JsonSnapshot;
}
export function readFrame(frame: unknown, previous?: LiveBase): LiveBase {
	if (!isRecord(frame) || typeof frame.token !== "string" || !frame.token || frame.token.length > 256)
		throw new TypeError("Invalid live frame.");
	const { token } = frame;
	if (frame.kind === "snapshot") return { token, value: applyDelta(frame.value, [], { immutable: true }) };
	if (frame.kind !== "delta" || !previous || previous.token !== frame.base)
		throw new TypeError("Missing live resource base.");
	const { edits } = frame;
	return { token, value: applyDelta(previous.value, edits, { immutable: true }) };
}

const encoder = new TextEncoder();
const size = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

export function frameStore({ entries = 32, bytes = 4 * 1024 * 1024 } = {}) {
	for (const n of [entries, bytes])
		if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Invalid frame budget.");
	// Downstream tokens are strings. A private symbol per route keeps upstream bases
	// unreachable by remote readers while charging both to the same budget.
	const frames = new Map<string | symbol, LiveBase & { scope: string; size: number }>();
	let used = 0;
	function drop(key: string | symbol) {
		const saved = frames.get(key);
		if (saved) {
			used -= saved.size;
			frames.delete(key);
		}
	}
	function remember(key: string | symbol, scope: string, revision: LiveBase) {
		const weight = size(revision.value);
		drop(key);
		if (weight <= bytes) {
			for (const item of frames.keys()) {
				if (frames.size < entries && used + weight <= bytes) break;
				drop(item);
			}
			frames.set(key, { ...revision, scope, size: weight });
			used += weight;
		}
		return weight;
	}
	function clear(scope?: string) {
		for (const [key, entry] of frames) if (scope === undefined || scope === entry.scope) drop(key);
	}
	const frame: LivePublisher["frame"] = (scope, input, after, options) => {
		const value = copyJson(input);
		const previous = after ? frames.get(after) : undefined;
		const edits = previous?.scope === scope ? diffJson(previous.value, value, options) : undefined;
		if (after && edits?.length === 0) return { kind: "delta", base: after, token: after, edits };
		const token = globalThis.crypto.randomUUID();
		const weight = remember(token, scope, { token, value });
		if (after && edits && size(edits) + after.length + 10 < weight)
			return { kind: "delta", token, base: after, edits };
		return { kind: "snapshot", token, value: structuredClone(value) };
	};
	return { frame, clear, previous: (id: symbol) => frames.get(id), remember, drop };
}
