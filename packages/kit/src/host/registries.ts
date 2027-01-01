import { byText } from "../text-order.ts";
import { derived, type ReadableState } from "../state/derived.ts";

type ReadState = <T>(source: ReadableState<T>) => T;

/** An adapter converts one declared producer version to the reader's current value. */
export interface RegistryOptions<T> {
	readonly version: number;
	readonly parse: (value: unknown) => T;
	readonly adapters?: Readonly<Record<number, (value: unknown) => T>>;
}

export interface ContributionOrder {
	/** Lower values come first. Ties follow plugin name, then declaration order. */
	readonly order?: number;
}

/** A revision-owned live value. Use defineRegistry to create contributions. */
export interface RegistryContribution extends ContributionOrder {
	readonly registry: string;
	readonly version: number;
	readonly id: string;
	readonly source: ReadableState<unknown>;
}

export interface Registry<T> {
	readonly name: string;
	readonly version: number;
	item(id: string, value: T, options?: ContributionOrder): RegistryContribution;
	source(id: string, source: ReadableState<T>, options?: ContributionOrder): RegistryContribution;
	computed(id: string, compute: (read: ReadState) => T, options?: ContributionOrder): RegistryContribution;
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

type ContributionKey = { readonly plugin: string; readonly id: string };

export interface RegistryReader {
	readonly consumer: string;
	/** Each required ID must still belong to the named provider. */
	readonly required?: readonly ContributionKey[];
}

export type RegistryDiagnostic = ContributionKey & {
	readonly registry: string;
	readonly consumer: string;
	readonly readerVersion: number;
} & (
		| { readonly kind: "missing" }
		| { readonly kind: "source" | "unsupported" | "conversion"; readonly version: number; readonly revision: number }
	);

export interface RegistryReport<T> {
	readonly items: readonly RegistryItem<T>[];
	readonly diagnostics: readonly RegistryDiagnostic[];
}

type RegistrationDiagnostic = ContributionKey & {
	readonly kind: "registration";
	readonly revision: number;
} & (
		| { readonly registry: string; readonly version: number; readonly reason: "source" | "duplicate" }
		| { readonly catalog: string; readonly reason: "schema" | "duplicate" | "value" }
	);

/** The public identity of a failed contribution. Never retain the input or a plugin's exception. */
export class ContributionError extends TypeError {
	readonly diagnostic: RegistryDiagnostic | RegistrationDiagnostic;
	constructor(diagnostic: RegistryDiagnostic | RegistrationDiagnostic) {
		const name = "registry" in diagnostic ? diagnostic.registry : diagnostic.catalog;
		const version = "version" in diagnostic ? ` version ${diagnostic.version}` : "";
		const entry = `${name}/${diagnostic.id}${version} from ${diagnostic.plugin}`;
		const problem = diagnostic.kind === "registration" ? diagnostic.reason : diagnostic.kind;
		const reason = problem === "source" ? "registry source" : problem;
		const detail =
			"consumer" in diagnostic ? ` for ${diagnostic.consumer} at version ${diagnostic.readerVersion}` : "";
		super(
			problem === "schema" ? `Incompatible catalog ${entry}.` : `Contribution ${entry}${detail} failed (${reason}).`,
		);
		this.name = "ContributionError";
		this.diagnostic = Object.freeze(diagnostic);
	}
}

class UnsupportedVersion extends TypeError {}

export class RegistryUnavailable extends Error {
	constructor() {
		super("The contribution's plugin revision is no longer active.");
	}
}

function checkName(name: string) {
	if (typeof name !== "string" || !/^[a-z][a-z0-9._-]{0,127}$/.test(name))
		throw new TypeError("Invalid registry or contribution name.");
}
function checkOrder(order: number | undefined) {
	if (order !== undefined && !Number.isSafeInteger(order)) throw new TypeError("Invalid contribution order.");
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
	function source(id: string, input: ReadableState<T>, { order }: ContributionOrder = {}): RegistryContribution {
		checkName(id);
		checkOrder(order);
		return Object.freeze({
			registry: name,
			version,
			id,
			...(order !== undefined && { order }),
			source: derived((read) => parse(read(input))),
		});
	}
	return Object.freeze({
		name,
		version,
		item(id: string, value: T, options?: ContributionOrder) {
			const checked = parse(value);
			return source(id, { getSnapshot: () => checked, subscribe: () => () => {} }, options);
		},
		source,
		computed(id: string, compute: (read: ReadState) => T, options?: ContributionOrder) {
			return source(id, derived(compute), options);
		},
		read(from: number, value: unknown): T {
			if (from === version) return parse(value);
			const adapt = adapters.get(from);
			if (!adapt)
				throw new UnsupportedVersion(`Unsupported registry version: ${name}@${from} for reader ${version}.`);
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

function registryItem<T>(owner: RegistryOwner, id: string, value: T): RegistryItem<T> {
	return Object.freeze({
		plugin: owner.plugin,
		revision: owner.revision,
		id,
		value,
		invoke: <R>(use: (value: T) => R | Promise<R>) => owner.invoke(() => use(value)),
	});
}

/** A staged selection. Live sources are observed only while a reader subscribes. */
export class ContributionRegistries {
	readonly #groups = new Map<string, Map<string, { owner: RegistryOwner; entry: RegistryContribution }>>();
	constructor(owners: readonly RegistryOwner[] = []) {
		const ordered = owners.flatMap((owner) => owner.contributions.map((entry) => ({ owner, entry })));
		const compareOwner = byText("plugin");
		for (const { entry } of ordered) checkOrder(entry.order);
		ordered.sort((a, b) => (a.entry.order ?? 0) - (b.entry.order ?? 0) || compareOwner(a.owner, b.owner));
		for (const { owner, entry } of ordered) {
			checkName(entry.registry);
			checkName(entry.id);
			checkVersion(entry.version);
			const failure = (reason: "source" | "duplicate") =>
				new ContributionError({
					kind: "registration",
					reason,
					plugin: owner.plugin,
					revision: owner.revision,
					registry: entry.registry,
					id: entry.id,
					version: entry.version,
				});
			if (typeof entry.source?.getSnapshot !== "function" || typeof entry.source.subscribe !== "function")
				throw failure("source");
			if (!owner.retained) {
				try {
					entry.source.getSnapshot();
				} catch {
					throw failure("source");
				}
			}
			const group =
				this.#groups.get(entry.registry) ??
				new Map<string, { owner: RegistryOwner; entry: RegistryContribution }>();
			if (group.has(entry.id)) throw failure("duplicate");
			group.set(entry.id, { owner, entry });
			this.#groups.set(entry.registry, group);
		}
	}
	read<T>(registry: Registry<T>, read: ReadState): readonly RegistryItem<T>[] {
		return Object.freeze(
			Array.from(this.#groups.get(registry.name)?.values() ?? [], ({ owner, entry }) => {
				return registryItem(owner, entry.id, registry.read(entry.version, read(entry.source)));
			}),
		);
	}

	/** Collect optional entries independently. Each reader caches its own conversions by producer and input. */
	static report<T>(
		selection: ReadableState<ContributionRegistries>,
		registry: Registry<T>,
		{ consumer, required = [] }: RegistryReader,
	): ReadableState<RegistryReport<T>> {
		checkName(consumer);
		const dependencies = new Map<string, string>();
		for (const { plugin, id } of required) {
			checkName(id);
			checkName(plugin);
			if (dependencies.has(id)) throw new TypeError("Duplicate registry dependency.");
			dependencies.set(id, plugin);
		}
		const reader = { registry: registry.name, consumer, readerVersion: registry.version };
		const cache = new WeakMap<RegistryContribution, { input: unknown; value: T }>();
		return derived((read) => {
			const group = read(selection).#groups.get(registry.name);
			for (const [id, plugin] of dependencies)
				if (group?.get(id)?.owner.plugin !== plugin)
					throw new ContributionError({ ...reader, plugin, id, kind: "missing" });
			const items: RegistryItem<T>[] = [];
			const diagnostics: RegistryDiagnostic[] = [];
			for (const { owner, entry } of group?.values() ?? []) {
				let source = true;
				try {
					const input = read(entry.source);
					source = false;
					let saved = cache.get(entry);
					if (!saved || !Object.is(saved.input, input)) {
						saved = { input, value: registry.read(entry.version, input) };
						cache.set(entry, saved);
					}
					items.push(registryItem(owner, entry.id, saved.value));
				} catch (error) {
					const diagnostic: RegistryDiagnostic = {
						...reader,
						plugin: owner.plugin,
						revision: owner.revision,
						id: entry.id,
						version: entry.version,
						kind: source ? "source" : error instanceof UnsupportedVersion ? "unsupported" : "conversion",
					};
					if (dependencies.has(entry.id)) throw new ContributionError(diagnostic);
					diagnostics.push(Object.freeze(diagnostic));
				}
			}
			return Object.freeze({ items: Object.freeze(items), diagnostics: Object.freeze(diagnostics) });
		});
	}
}
