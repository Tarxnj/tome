import type { Static, TSchema } from "typebox";
import { immutable } from "../json-tree.ts";
import { checked } from "./contract.ts";

export interface PresenceOptions {
	/** Values expire unless the authenticated publisher refreshes them. Default 6 seconds. */
	readonly lifetimeMs?: number;
	/** Maximum live publishers across all scopes. Default 512. */
	readonly maxEntries?: number;
	/** Maximum live publishers in one scope. Default 32. */
	readonly maxPerScope?: number;
}

export type PresenceValue<T> = { readonly key: string; readonly value: T };

/** Bounded, transient presence. The host supplies authorized scope and publisher keys, never the payload. */
export function createPresence<S extends TSchema>(schema: S, options: PresenceOptions = {}) {
	type Entry = PresenceValue<Static<S>> & { expires: number };
	const lifetime = options.lifetimeMs ?? 6000;
	const limit = options.maxEntries ?? 512;
	const perScope = options.maxPerScope ?? 32;
	for (const value of [lifetime, limit, perScope])
		if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("Invalid presence limit.");
	const groups = new Map<string, Map<string, Entry>>();
	let size = 0;

	function expire() {
		const now = Date.now();
		for (const [scope, group] of groups) {
			for (const [key, entry] of group) {
				if (entry.expires <= now) {
					group.delete(key);
					size--;
				}
			}
			if (!group.size) groups.delete(scope);
		}
	}

	return {
		publish(scope: string, key: string, raw: unknown): void {
			const value = immutable(checked(schema, raw));
			expire();
			const group = groups.get(scope) ?? new Map<string, Entry>();
			if (!group.has(key) && (size >= limit || group.size >= perScope))
				throw new RangeError("Presence capacity reached.");
			if (!group.has(key)) size++;
			group.set(key, { key, value, expires: Date.now() + lifetime });
			groups.set(scope, group);
		},
		snapshot(scope: string): readonly PresenceValue<Static<S>>[] {
			expire();
			return Object.freeze(
				[...(groups.get(scope)?.values() ?? [])].map(({ key, value }) => Object.freeze({ key, value })),
			);
		},
		remove(scope: string, key: string): void {
			const group = groups.get(scope);
			if (group?.delete(key)) size--;
			if (!group?.size) groups.delete(scope);
		},
		clear(): void {
			groups.clear();
			size = 0;
		},
	};
}
