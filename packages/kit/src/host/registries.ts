import { derived, type ReadableState } from "../state/derived.ts";

type ReadState = <T>(source: ReadableState<T>) => T;

/** An adapter converts one declared producer version to the reader's current value. */
export interface RegistryOptions<T> {
	readonly version: number;
	readonly parse: (value: unknown) => T;
	readonly adapters?: Readonly<Record<number, (value: unknown) => T>>;
}

/** A revision-owned live value. Use defineRegistry to create contributions. */
export interface RegistryContribution {
	readonly registry: string;
	readonly version: number;
	readonly id: string;
	readonly source: ReadableState<unknown>;
}

export interface Registry<T> {
	readonly name: string;
	readonly version: number;
	item(id: string, value: T): RegistryContribution;
	source(id: string, source: ReadableState<T>): RegistryContribution;
	computed(id: string, compute: (read: ReadState) => T): RegistryContribution;
	/** Validate or adapt a contribution at the reader boundary. */
	read(version: number, value: unknown): T;
}

export interface RegistryItem<T> {
	readonly plugin: string;
	readonly revision: number;
	readonly id: string;
	readonly value: T;
	/** Keep the producing revision alive during an invocation. Retired handles reject new work. */
	invoke<R>(use: (value: T) => R | Promise<R>): Promise<R>;
}

export class RegistryUnavailable extends Error {
	constructor() {
		super("The contribution's plugin revision is no longer active.");
	}
}

function checkName(name: string) {
	if (typeof name !== "string" || !/^[a-z][a-z0-9._-]{0,127}$/.test(name))
		throw new TypeError("Invalid registry or contribution name.");
}
function checkVersion(version: number) {
	if (!Number.isSafeInteger(version) || version < 1) throw new TypeError("Invalid registry version.");
}

/** Declare a typed registry for live values, including functions. Snapshots belong to the producer. */
export function defineRegistry<T>(name: string, options: RegistryOptions<T>): Registry<T> {
	checkName(name);
	checkVersion(options.version);
	if (typeof options.parse !== "function") throw new TypeError("Expected a registry parser.");
	const { version, parse } = options;
	const adapters = new Map<number, (value: unknown) => T>();
	for (const [raw, adapt] of Object.entries(options.adapters ?? {})) {
		const from = Number(raw);
		checkVersion(from);
		if (from === version || String(from) !== raw || typeof adapt !== "function")
			throw new TypeError("Invalid registry adapter.");
		adapters.set(from, adapt);
	}
	function source(id: string, input: ReadableState<T>): RegistryContribution {
		checkName(id);
		return Object.freeze({ registry: name, version, id, source: derived((read) => parse(read(input))) });
	}
	return Object.freeze({
		name,
		version,
		item(id: string, value: T) {
			const checked = parse(value);
			return source(id, { getSnapshot: () => checked, subscribe: () => () => {} });
		},
		source,
		computed(id: string, compute: (read: ReadState) => T) {
			return source(id, derived(compute));
		},
		read(from: number, value: unknown): T {
			if (from === version) return parse(value);
			const adapt = adapters.get(from);
			if (!adapt) throw new TypeError(`Unsupported registry version: ${name}@${from} for reader ${version}.`);
			return parse(adapt(value));
		},
	});
}

export interface RegistryOwner {
	readonly plugin: string;
	readonly revision: number;
	/** An unchanged service already validated its sources when it first joined the selection. */
	readonly retained?: boolean;
	readonly contributions: readonly RegistryContribution[];
	invoke<T>(use: () => T | Promise<T>): Promise<T>;
}

/** A staged selection. Live sources are observed only while a reader subscribes. */
export class ContributionRegistries {
	readonly #groups = new Map<string, Map<string, { owner: RegistryOwner; entry: RegistryContribution }>>();
	constructor(owners: readonly RegistryOwner[] = []) {
		for (const owner of owners)
			for (const entry of owner.contributions) {
				checkName(entry.registry);
				checkName(entry.id);
				checkVersion(entry.version);
				if (typeof entry.source?.getSnapshot !== "function" || typeof entry.source.subscribe !== "function")
					throw new TypeError("Invalid live registry source.");
				if (!owner.retained) entry.source.getSnapshot();
				const group =
					this.#groups.get(entry.registry) ??
					new Map<string, { owner: RegistryOwner; entry: RegistryContribution }>();
				if (group.has(entry.id))
					throw new TypeError(`Duplicate registry contribution: ${entry.registry}/${entry.id}.`);
				group.set(entry.id, { owner, entry });
				this.#groups.set(entry.registry, group);
			}
	}
	read<T>(registry: Registry<T>, read: ReadState): readonly RegistryItem<T>[] {
		return Object.freeze(
			Array.from(this.#groups.get(registry.name)?.values() ?? [], ({ owner, entry }) => {
				const value = registry.read(entry.version, read(entry.source));
				return Object.freeze({
					plugin: owner.plugin,
					revision: owner.revision,
					id: entry.id,
					value,
					invoke: <R>(use: (value: T) => R | Promise<R>) => owner.invoke(() => use(value)),
				});
			}),
		);
	}
}
