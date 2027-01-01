import { Format } from "typebox/format";
import { Check, Meta } from "typebox/schema";
import { Value } from "typebox/value";
import { isJsonValue, isRecord } from "./is-record.ts";
import { mapSubschemas, prepareSchema, type SchemaNode } from "./input-schema.ts";

const draft2019 = "https://json-schema.org/draft/2019-09";
const draft2020 = "https://json-schema.org/draft/2020-12";
const dialects = {
	"7": "http://json-schema.org/draft-07/schema#",
	"2019-09": `${draft2019}/schema`,
	"2020-12": `${draft2020}/schema`,
} as const;
export type SchemaDraft = keyof typeof dialects;
export type InputValidationOptions = {
	draft?: SchemaDraft;
	coerce?: boolean;
	/** Resolve external references from these local schemas, keyed by absolute URI. */
	documents?: Readonly<Record<string, object | boolean>>;
	/** Enforce recognized string formats. A local dialect can require them too. */
	assertFormats?: boolean;
	/** Also evaluate the older dependencies keyword in newer drafts. */
	legacyDependencies?: boolean;
};
type Documents = Record<string, Record<string, unknown>>;

type Dialect = { draft: SchemaDraft; local?: { id: string; meta: Record<string, unknown> } };
function declaredDialect(schema: Record<string, unknown>, documents?: Documents): Dialect | undefined {
	if (!Object.hasOwn(schema, "$schema")) return;
	const id = schema.$schema;
	if (id === dialects["2019-09"]) return { draft: "2019-09" };
	if (id === dialects["2020-12"]) return { draft: "2020-12" };
	if (typeof id === "string") {
		if (/^https?:\/\/json-schema\.org\/draft-07\/schema#?$/.test(id)) return { draft: "7" };
		const meta = documents?.[id];
		if (meta) {
			const draft = declaredDialect(meta)?.draft;
			if (!draft || draft === "7") throw new TypeError("Invalid local meta-schema");
			return { draft, local: { id, meta } };
		}
	}
	throw new TypeError("Expected a draft 7, 2019-09 or 2020-12 schema");
}

const shared = {
	core: [],
	"meta-data": [],
	content: [],
	validation: [
		"type",
		"enum",
		"const",
		"multipleOf",
		"maximum",
		"exclusiveMaximum",
		"minimum",
		"exclusiveMinimum",
		"minLength",
		"maxLength",
		"pattern",
		"maxItems",
		"minItems",
		"uniqueItems",
		"minContains",
		"maxContains",
		"maxProperties",
		"minProperties",
		"required",
		"dependentRequired",
	],
	applicator: [
		"prefixItems",
		"items",
		"contains",
		"properties",
		"patternProperties",
		"additionalProperties",
		"propertyNames",
		"dependentSchemas",
		"allOf",
		"anyOf",
		"oneOf",
		"not",
		"if",
		"then",
		"else",
	],
};
const unevaluated = ["unevaluatedProperties", "unevaluatedItems"];
const vocabularies = {
	[draft2019]: { ...shared, format: [], applicator: [...shared.applicator, ...unevaluated, "additionalItems"] },
	[draft2020]: { ...shared, "format-annotation": [], "format-assertion": [], unevaluated },
};

// A local meta-schema can select whole vocabularies. Never ignore an unknown required one.
function vocabularyRules(id: string, meta: Record<string, unknown>, doc: object, documents: Documents) {
	const base = meta.$schema === dialects["2019-09"] ? draft2019 : draft2020;
	const vocabulary = meta.$vocabulary;
	if (!isRecord(vocabulary) || meta.$id !== id || vocabulary[`${base}/vocab/core`] !== true)
		throw new TypeError("Invalid local meta-schema");
	const ignored: string[] = [];
	const supported = new Set<string>();
	for (const [name, keys] of Object.entries(vocabularies[base])) {
		const uri = `${base}/vocab/${name}`;
		supported.add(uri);
		if (!Object.hasOwn(vocabulary, uri)) ignored.push(...keys);
	}
	for (const [uri, required] of Object.entries(vocabulary))
		if (required && !supported.has(uri)) throw new TypeError(`Unsupported vocabulary: ${uri}`);
	if (!Value.Check(documents, meta, doc)) throw new TypeError("Schema does not satisfy the local meta-schema");
	return {
		ignored,
		requireFormats:
			base === draft2020
				? Object.hasOwn(vocabulary, `${base}/vocab/format-assertion`)
				: vocabulary[`${base}/vocab/format`] === true,
	};
}

const addedIn2020 = ["$dynamicRef", "$dynamicAnchor", "prefixItems"];
const recursiveKeywords = ["$recursiveRef", "$recursiveAnchor"];
const addedAfterDraft7 = [
	...addedIn2020,
	"dependentRequired",
	"dependentSchemas",
	"minContains",
	"maxContains",
	...unevaluated,
	"$anchor",
];

// Only traverse schema positions. An enum member or default can itself contain keyword names.
function prepareDocument(
	schema: Record<string, unknown>,
	selected: SchemaDraft,
	documents: Documents,
	options: InputValidationOptions,
) {
	const { local, draft } = declaredDialect(schema, documents) ?? {};
	const { ignored, requireFormats } = local
		? vocabularyRules(local.id, local.meta, schema, documents)
		: { ignored: [], requireFormats: false };
	if (selected !== "2019-09") ignored.push(...recursiveKeywords);
	if (selected === "7") ignored.push(...addedAfterDraft7);
	else {
		if (!options.legacyDependencies) ignored.push("dependencies");
		if (selected === "2020-12") ignored.push("additionalItems");
		else ignored.push(...addedIn2020);
	}
	if (!options.assertFormats && !requireFormats) ignored.push("format");
	function visit(node: SchemaNode) {
		const entry: Record<string, unknown> = { ...node };
		const declared = local && entry.$schema === local.id ? draft : declaredDialect(entry)?.draft;
		if (declared && declared !== selected) throw new TypeError("Conflicting schema drafts");
		if (selected === "7" && typeof entry.$ref === "string") {
			for (const key of Object.keys(entry)) if (!["$ref", "definitions", "$defs"].includes(key)) delete entry[key];
		}
		for (const name of ignored) delete entry[name];
		if (requireFormats && typeof entry.format === "string" && !Format.Has(entry.format))
			throw new TypeError(`Unsupported required format: ${entry.format}`);
		mapSubschemas(entry, visit);
		return entry;
	}
	const normalized = visit(schema);
	if (!Check(Meta[dialects[selected]], local ? normalized : schema)) throw new TypeError("Invalid JSON schema");
	return normalized;
}

function copySchema(spec: unknown): Record<string, unknown> {
	if (typeof spec === "boolean") return spec ? {} : { not: {} };
	if (!isRecord(spec) || !isJsonValue(spec)) throw new TypeError("Expected a JSON schema");
	return structuredClone(spec);
}

export function prepareInputSchema(spec: object | boolean, options: InputValidationOptions) {
	const { draft, documents = {}, assertFormats = false, legacyDependencies = false } = options;
	if (typeof assertFormats !== "boolean") throw new TypeError("Expected a boolean assertFormats option");
	if (typeof legacyDependencies !== "boolean") throw new TypeError("Expected a boolean legacyDependencies option");
	if (!isRecord(documents) || !isJsonValue(documents)) throw new TypeError("Expected schema documents");
	const sources: Documents = Object.create(null);
	for (const [name, doc] of Object.entries(documents)) {
		const uri = new URL(name);
		if (uri.hash) throw new TypeError("Expected a schema document URI without a fragment");
		uri.hash = "";
		if (Object.hasOwn(sources, uri.href)) throw new TypeError("Duplicate schema document URI");
		sources[uri.href] = copySchema(doc);
	}
	const schema = copySchema(spec);
	const selected = draft ?? declaredDialect(schema, sources)?.draft ?? "2020-12";
	if (!Object.hasOwn(dialects, selected)) throw new TypeError("Invalid JSON schema draft");
	const local = new Map<string, SchemaNode>();
	for (const [uri, source] of Object.entries(sources))
		local.set(uri, prepareDocument(source, declaredDialect(source, sources)?.draft ?? selected, sources, options));
	return prepareSchema(
		prepareDocument(schema, selected, sources, options),
		(shape, refs) => ({
			Check: (value): value is unknown => Value.Check(refs, shape, value),
		}),
		local,
	);
}
