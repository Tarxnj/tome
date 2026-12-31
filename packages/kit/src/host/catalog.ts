import type { Static, TSchema } from "typebox";
import { ContributionError } from "./registries.ts";
import { jsonEqual } from "../json.ts";
import { immutable } from "../json-tree.ts";
import { readJsonSchema } from "../transport/schema.ts";

export type CatalogItem<T> = { readonly plugin: string; readonly id: string; readonly value: T };
export interface Contribution {
	readonly catalog: string;
	readonly schema: TSchema;
	readonly id: string;
	readonly value: unknown;
}
export interface Catalog<S extends TSchema> {
	readonly name: string;
	readonly schema: S;
	item(id: string, value: Static<S>): Contribution;
}

function checkName(name: string) {
	if (typeof name !== "string" || !/^[a-z][a-z0-9._-]{0,127}$/.test(name))
		throw new TypeError("Invalid catalog or item name.");
}

/** A shared schema for declarative contributions, such as menu entries or commands. */
export function defineCatalog<const S extends TSchema>(name: string, schema: S): Catalog<S> {
	checkName(name);
	return {
		name,
		schema,
		item(id, value) {
			checkName(id);
			return { catalog: name, schema, id, value: immutable(readJsonSchema(schema, value)) };
		},
	};
}

type Group = { schema: TSchema; entries: Map<string, CatalogItem<unknown>> };
export class Catalogs {
	readonly #groups = new Map<string, Group>();
	add(plugin: string, items: readonly Contribution[], revision: number) {
		for (const { catalog, schema, id, value } of items) {
			checkName(catalog);
			checkName(id);
			const group = this.#groups.get(catalog) ?? { schema, entries: new Map<string, CatalogItem<unknown>>() };
			const failure = (reason: "schema" | "duplicate" | "value") =>
				new ContributionError({ kind: "registration", reason, plugin, revision, catalog, id });
			if (!jsonEqual(group.schema, schema)) throw failure("schema");
			if (group.entries.has(id)) throw failure("duplicate");
			try {
				group.entries.set(id, { plugin, id, value: immutable(readJsonSchema(schema, value)) });
			} catch {
				throw failure("value");
			}
			this.#groups.set(catalog, group);
		}
	}
	read<S extends TSchema>(catalog: Catalog<S>): readonly CatalogItem<Static<S>>[] {
		const group = this.#groups.get(catalog.name);
		if (!group) return Object.freeze([]);
		if (!jsonEqual(group.schema, catalog.schema)) throw new TypeError(`Incompatible catalog: ${catalog.name}`);
		return immutable(
			[...group.entries.values()].map(({ plugin, id, value }) => ({
				plugin,
				id,
				value: readJsonSchema(catalog.schema, value),
			})),
		);
	}
}
