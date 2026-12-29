import type { Static, TSchema } from "typebox";
import { jsonEqual } from "../json.ts";
import { immutable } from "../json-tree.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { checked } from "./contract.ts";
import { hasBytes } from "./values.ts";

/** Keep a bounded set of validated rows for keyed reads and live queries. Equal rows keep their identity. */
export function createObjectIndex<S extends TSchema>(
	schema: S,
	options: {
		readonly capacity: number;
		key(row: Static<S>): string;
		compare(left: Static<S>, right: Static<S>): number;
	},
) {
	type Row = Static<S>;
	type Entry = { id: string; row: Row };
	const { capacity } = options;
	if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Invalid object index capacity.");
	if (hasBytes(schema)) throw new TypeError("Object index rows require a JSON schema.");
	const entries = new Map<string, Entry>();
	const ordered: Entry[] = [];
	const listeners = new ListenerSet();
	let readers = 0;
	function select<T>(read: () => T): T {
		readers++;
		try {
			return read();
		} finally {
			readers--;
		}
	}
	function assertWritable() {
		if (readers) throw new Error("Cannot change the object index during selection.");
	}
	function changed() {
		for (const listener of listeners.snapshot()) notifyObserver(listener);
	}
	function position(next: Entry) {
		let left = 0,
			right = ordered.length;
		while (left < right) {
			const middle = Math.floor((left + right) / 2);
			const current = ordered[middle];
			if (!current) throw new Error("Object index changed during comparison.");
			const order = options.compare(next.row, current.row);
			if (!Number.isFinite(order)) throw new TypeError("Invalid object index comparison.");
			if (order < 0 || (order === 0 && next.id <= current.id)) right = middle;
			else left = middle + 1;
		}
		return left;
	}
	return {
		subscribe(listener: () => void): () => void {
			return listeners.subscribe(() => listener());
		},
		get: (id: string): Row | undefined => entries.get(id)?.row,
		set(value: Row) {
			assertWritable();
			const row = immutable(checked(schema, value));
			const id = select(() => options.key(row));
			if (typeof id !== "string" || !id) throw new TypeError("Invalid object index key.");
			const previous = entries.get(id);
			if (previous && jsonEqual(previous.row, row)) return;
			if (!previous && entries.size >= capacity) throw new RangeError("Object index capacity reached.");
			const entry = { id, row };
			let at = select(() => position(entry));
			if (previous) {
				const before = ordered.indexOf(previous);
				ordered.splice(before, 1);
				if (before < at) at--;
			}
			ordered.splice(at, 0, entry);
			entries.set(id, entry);
			changed();
		},
		remove(id: string) {
			assertWritable();
			const previous = entries.get(id);
			if (!previous) return;
			ordered.splice(ordered.indexOf(previous), 1);
			entries.delete(id);
			changed();
		},
		/** Apply the caller's visibility predicate before computing the page and whether more rows exist. */
		page(limit: number, include?: (row: Row) => boolean) {
			if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid object page limit.");
			return select(() => {
				const items: Row[] = [];
				for (const { row } of ordered) {
					if (include && include(row) !== true) continue;
					if (items.length === limit) return { items, hasMore: true };
					items.push(row);
				}
				return { items, hasMore: false };
			});
		},
	};
}
