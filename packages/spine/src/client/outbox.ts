import { Type, type Static, type TSchema } from "typebox";
import { Check } from "typebox/value";
import { copyJson, isRecord, jsonEqual, parseJson, type JsonValue } from "../json.ts";

export interface OfflineStorage {
	readonly length: number;
	key(index: number): string | null;
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}
export interface OfflineVersion<T> {
	readonly value: T;
	readonly revision: number;
	/** An opaque description of who may read the result. Changes require human review. */
	readonly audience: string;
}
export interface PendingEdit<T> {
	readonly id: string;
	readonly key: string;
	readonly base: OfflineVersion<T>;
	readonly value: T;
}
export interface OfflineConflict {
	readonly id: string;
	readonly reason: "conflict" | "audience" | "uncertain";
}
export interface OfflineTarget<T> {
	read(key: string): Promise<OfflineVersion<T>>;
	/** Commit only if this revision and audience are still current. Reject any mismatch. */
	write(key: string, expected: number, value: T, audience: string): Promise<void>;
}
export interface Outbox<T> {
	stage(key: string, base: OfflineVersion<T>, value: T): string;
	pending(): PendingEdit<T>[];
	discard(id: string): void;
	flush(target: OfflineTarget<T>): Promise<OfflineConflict[]>;
}

const conflict = Symbol("conflict");
type Field = JsonValue | undefined;

function merge(base: Field, local: Field, remote: Field): Field | typeof conflict {
	if (jsonEqual(local, remote) || jsonEqual(base, remote)) return local;
	if (jsonEqual(base, local)) return remote;
	if (!isRecord(base) || !isRecord(local) || !isRecord(remote)) return conflict;
	const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
	const result: [string, JsonValue][] = [];
	for (const key of keys) {
		const value = merge(
			Object.hasOwn(base, key) ? base[key] : undefined,
			Object.hasOwn(local, key) ? local[key] : undefined,
			Object.hasOwn(remote, key) ? remote[key] : undefined,
		);
		if (value === conflict) return conflict;
		if (value !== undefined) result.push([key, value]);
	}
	return Object.fromEntries(result);
}

const label = Type.String({ minLength: 1 });
const revision = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const strict = { additionalProperties: false };
const deliveries = new WeakMap<OfflineStorage, Map<string, Promise<OfflineConflict[]>>>();

/** One storage record per conditional data edit. Supply a private storage scope per caller and resource. */
export function openOutbox<S extends TSchema>(schema: S, scope: string, storage: OfflineStorage): Outbox<Static<S>> {
	if (!scope.trim()) throw new TypeError("Missing offline scope.");
	const prefix = `tome.edit.1/${encodeURIComponent(scope)}/`;
	const version = Type.Object({ revision, audience: label, value: Type.Unknown() }, strict);
	const shape = Type.Object(
		{ id: label, key: label, base: version, value: Type.Unknown(), attempt: Type.Optional(revision) },
		strict,
	);
	function decode(id: string, text: string) {
		const entry: unknown = parseJson(text);
		if (!Check(shape, entry) || entry.id !== id) throw new TypeError("Invalid offline edit.");
		if (!Check(schema, entry.value) || !Check(schema, entry.base.value))
			throw new TypeError("Invalid offline value.");
		return { ...entry, base: { ...entry.base, value: entry.base.value }, value: entry.value };
	}
	function pending() {
		const edits = [];
		for (let i = 0; i < storage.length; i++) {
			const k = storage.key(i);
			if (!k?.startsWith(prefix)) continue;
			const raw = storage.getItem(k);
			if (raw !== null) edits.push(decode(k.slice(prefix.length), raw));
		}
		return edits;
	}
	function discard(id: string) {
		storage.removeItem(prefix + id);
	}
	const active = deliveries.get(storage) ?? new Map<string, Promise<OfflineConflict[]>>();
	deliveries.set(storage, active);
	async function send(target: OfflineTarget<Static<S>>) {
		const conflicts: OfflineConflict[] = [];
		for (const edit of pending()) {
			const { base, key, value, id } = edit;
			const current: unknown = copyJson(await target.read(key));
			if (!Check(version, current) || !Check(schema, current.value)) throw new TypeError("Invalid remote version.");
			const raw = storage.getItem(prefix + id);
			if (raw === null) continue;
			const saved = decode(id, raw);
			if (!jsonEqual(edit, saved)) continue;
			if (current.audience !== base.audience) {
				conflicts.push({ id, reason: "audience" });
				continue;
			}
			const combined =
				current.revision < base.revision
					? conflict
					: merge(copyJson(base.value), copyJson(value), copyJson(current.value));
			if (combined !== conflict && jsonEqual(combined, current.value)) {
				discard(id);
				continue;
			}
			if (edit.attempt !== undefined && edit.attempt !== current.revision) {
				conflicts.push({ id, reason: "uncertain" });
				continue;
			}
			if (combined === conflict || combined === undefined || !Check(schema, combined)) {
				conflicts.push({ id, reason: "conflict" });
				continue;
			}
			const attempted = JSON.stringify({ ...edit, attempt: current.revision });
			storage.setItem(prefix + id, attempted);
			await target.write(key, current.revision, combined, current.audience);
			if (storage.getItem(prefix + id) === attempted) discard(id);
		}
		return conflicts;
	}
	return {
		stage(key, base, value) {
			const id = globalThis.crypto.randomUUID();
			const text = JSON.stringify(copyJson({ id, key, base, value }));
			decode(id, text);
			storage.setItem(prefix + id, text);
			return id;
		},
		pending,
		discard,
		async flush(target) {
			while (active.has(prefix)) await active.get(prefix);
			// Keep the re-read, write and acknowledgement together across tabs.
			const locks = typeof window === "undefined" ? undefined : window.navigator?.locks;
			const sending = Promise.resolve().then(() =>
				locks ? locks.request(prefix, () => send(target)) : send(target),
			);
			active.set(prefix, sending);
			try {
				return await sending;
			} finally {
				active.delete(prefix);
			}
		},
	};
}
