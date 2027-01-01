import { isRecord } from "./is-record.ts";
import { Type } from "typebox";
import { Format } from "typebox/format";
import { Compile } from "typebox/compile";
import type { TLocalizedValidationError } from "typebox/error";
import { NextUri } from "typebox/schema";
import { Value } from "typebox/value";

export type Schema = SchemaNode | boolean;
export interface SchemaNode {
	type?: string | string[];
	properties?: Record<string, Schema>;
	patternProperties?: Record<string, Schema>;
	required?: string[];
	items?: Schema | Schema[];
	prefixItems?: Schema[];
	additionalItems?: Schema;
	additionalProperties?: boolean | Schema;
	allOf?: Schema[];
	anyOf?: Schema[];
	oneOf?: Schema[];
	not?: Schema;
	if?: Schema;
	then?: Schema;
	else?: Schema;
	const?: unknown;
	enum?: unknown[];
	$ref?: string;
	$id?: string;
	$anchor?: string;
	$dynamicAnchor?: string;
}
type CheckedSchema = Pick<ReturnType<typeof Compile>, "Check">;
interface PatternContext {
	legacyProperties: boolean;
	keys?: ReadonlySet<string>;
}
export interface PreparedSchema {
	schema: SchemaNode;
	build: typeof compile;
	documents: ReadonlyMap<string, SchemaNode>;
	links: Map<SchemaNode, { name: string; target: Schema }>;
	references: Record<string, object>;
	validators: WeakMap<object, CheckedSchema>;
	legacyProperties: boolean;
}
const cache = new WeakMap<object, PreparedSchema>();
export function resolve(schema: SchemaNode, root: PreparedSchema): Schema {
	const visited = new Set<Schema>();
	while (typeof schema.$ref === "string" && !visited.has(schema)) {
		visited.add(schema);
		const target = root.links.get(schema)?.target;
		if (target === undefined) break;
		if (typeof target === "boolean") return target;
		schema = target;
	}
	return schema;
}
function propertyKeys(value: unknown): Set<string> {
	const keys = new Set<string>();
	const pending = [value];
	while (pending.length) {
		const current = pending.pop();
		if (typeof current !== "object" || current === null) continue;
		for (const key of Object.keys(current)) {
			keys.add(key);
			pending.push(Reflect.get(current, key));
		}
	}
	return keys;
}
export function patternExpression(source: string): RegExp {
	try {
		return new RegExp(source, "u");
	} catch {
		return new RegExp(source);
	}
}
export function prepareSchema(
	parameters: SchemaNode,
	build = compile,
	documents?: ReadonlyMap<string, SchemaNode>,
): PreparedSchema {
	const cached = cache.get(parameters);
	if (cached) return cached;

	const resources = new Map<string, SchemaNode>();
	function register(id: string, schema: SchemaNode) {
		if (documents && resources.has(id) && resources.get(id) !== schema)
			throw new TypeError(`Duplicate schema identifier: ${id}`);
		resources.set(id, schema);
	}
	const pending: { node: SchemaNode; ref: string; base: string }[] = [];
	function collect(node: SchemaNode, base: string): SchemaNode {
		const copy = { ...node };
		if (typeof node.$id === "string") {
			const id = NextUri(node.$id, base);
			if (id.hash) register(id.href, copy);
			else {
				base = id.href.replace(/#$/, "");
				register(base, copy);
			}
		}
		for (const anchor of [node.$anchor, node.$dynamicAnchor])
			if (typeof anchor === "string") register(`${base}#${anchor}`, copy);
		if (typeof node.$ref === "string") pending.push({ node: copy, ref: node.$ref, base });
		mapSubschemas(copy, (child) => collect(child, base));
		return copy;
	}

	const local = new Map<string, SchemaNode>();
	if (documents)
		for (const [uri, doc] of documents) {
			const source = collect(doc, uri);
			register(uri, source);
			local.set(uri, source);
		}
	const base = "schema://tool/";
	const schema = collect(parameters, base);
	if (!resources.has(base)) resources.set(base, schema);
	const links: PreparedSchema["links"] = new Map();
	for (const { node, ref, base } of pending) {
		let uri: URL, fragment: string;
		try {
			uri = NextUri(ref, base);
			fragment = decodeURIComponent(uri.hash.slice(1));
		} catch {
			continue;
		}
		const name = uri.href;
		uri.hash = "";
		const target: unknown = fragment.startsWith("/")
			? Value.Pointer.Get(resources.get(uri.href), fragment)
			: resources.get(fragment ? `${uri.href}#${fragment}` : uri.href);
		if (isRecord(target) || typeof target === "boolean") links.set(node, { name, target });
	}
	const root: PreparedSchema = {
		schema,
		documents: local,
		build,
		links,
		references: {},
		validators: new WeakMap(),
		legacyProperties: false,
	};
	const patterns: PatternContext = { legacyProperties: false };
	const normalized = schemaForValidation(schema, root, patterns);
	root.references = referenceSchemas(root, patterns);
	root.legacyProperties = patterns.legacyProperties;
	if (!root.legacyProperties) root.validators.set(schema, build(normalized, root.references));
	cache.set(parameters, root);
	return root;
}
function referenceSchemas(root: PreparedSchema, patterns?: PatternContext): Record<string, object> {
	const references: PreparedSchema["references"] = Object.create(null);
	for (const [name, doc] of root.documents) references[name] = schemaForValidation(doc, root, patterns);
	for (const { name, target } of root.links.values()) {
		if (Object.hasOwn(references, name)) continue;
		references[name] =
			typeof target === "boolean"
				? target
					? Type.Unknown()
					: Type.Never()
				: schemaForValidation(target, root, patterns);
	}
	return references;
}
// International mailboxes can also use a bracketed IP instead of a domain name.
function internationalMailbox(value: unknown): boolean {
	if (typeof value !== "string" || Format.IsIdnEmail(value)) return true;
	const start = value.lastIndexOf("@[");
	if (start < 1 || !value.endsWith("]") || !Format.IsIdnEmail(`${value.slice(0, start)}@example.test`)) return false;
	const literal = value.slice(start + 2, -1);
	return /^ipv6:/i.test(literal) ? Format.IsIPv6(literal.slice(5)) : Format.IsIPv4(literal);
}

function schemaForValidation(schema: SchemaNode, root: PreparedSchema, patterns?: PatternContext): object {
	const copy: Record<string, unknown> = { ...schema };
	if (typeof schema.$ref === "string") {
		const link = root.links.get(schema);
		if (!link || resolve(schema, root) === schema) return Type.Never();
		copy.$ref = link.name;
	}
	if (typeof copy.pattern === "string") {
		const expression = patternExpression(copy.pattern);
		if (!expression.unicode) copy.pattern = expression;
	}
	if (patterns) {
		let fields: Record<string, Schema> | undefined;
		for (const [pattern, field] of Object.entries(schema.patternProperties ?? {})) {
			const expression = patternExpression(pattern);
			if (expression.unicode) continue;
			patterns.legacyProperties = true;
			if (!patterns.keys) continue;
			// The input fixes the set of keys, so an older expression can use an exact Unicode match.
			const names = [...patterns.keys].filter((key) => expression.test(key));
			const alternatives = names.map((key) => key.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
			let exact = names.length ? `^(?:${alternatives.join("|")})$(?![\\s\\S])` : "(?!)";
			fields ??= { ...schema.patternProperties };
			while (Object.hasOwn(fields, exact)) exact = `(?:${exact})`;
			fields[exact] = field;
			delete fields[pattern];
		}
		if (fields) copy.patternProperties = fields;
	}
	mapSubschemas(copy, (child) => schemaForValidation(child, root, patterns));
	if (copy.format === "idn-email") {
		delete copy.format;
		return Type.Refine(copy, internationalMailbox, () => "Expected an international email address");
	}
	return copy;
}
export function schemaBranch(value: unknown): Schema {
	if (typeof value === "boolean" || isRecord(value)) return value;
	throw new TypeError("Invalid schema branch");
}
export function mapSubschemas(copy: Record<string, unknown>, visit: (child: SchemaNode) => object): void {
	for (const key of ["$defs", "definitions", "properties", "patternProperties", "dependentSchemas", "dependencies"]) {
		const members = copy[key];
		if (isRecord(members))
			copy[key] = Object.fromEntries(
				Object.entries(members).map(([name, child]) => [name, isRecord(child) ? visit(child) : child]),
			);
	}
	for (const key of [
		"items",
		"prefixItems",
		"allOf",
		"anyOf",
		"oneOf",
		"additionalProperties",
		"additionalItems",
		"not",
		"if",
		"then",
		"else",
		"contains",
		"propertyNames",
		"unevaluatedProperties",
		"unevaluatedItems",
	]) {
		const child = copy[key];
		if (Array.isArray(child))
			copy[key] = Array.from(child, (item: unknown) => {
				const branch = schemaBranch(item);
				return typeof branch === "boolean" ? branch : visit(branch);
			});
		else if (isRecord(child)) copy[key] = visit(child);
	}
}

function compile(schema: object, references: PreparedSchema["references"]): CheckedSchema {
	try {
		return Compile(references, schema);
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		// Large enum expressions can exceed the compiler's stack; the interpreter checks the same schema.
		return { Check: (value): value is unknown => Value.Check(references, schema, value) };
	}
}
export function validator(schema: object, root: PreparedSchema): CheckedSchema {
	const old = root.validators.get(schema);
	if (old) return old;
	const compiled: CheckedSchema = root.legacyProperties
		? {
				Check: (value): value is unknown => {
					// TypeBox requires Unicode property patterns. Exact names preserve legacy UTF-16 matches for this input.
					const patterns: PatternContext = { legacyProperties: false, keys: propertyKeys(value) };
					return root
						.build(schemaForValidation(schema, root, patterns), referenceSchemas(root, patterns))
						.Check(value);
				},
			}
		: root.build(schemaForValidation(schema, root), root.references);
	root.validators.set(schema, compiled);
	return compiled;
}
export function schemaErrors(value: unknown, schema: SchemaNode, root: PreparedSchema): TLocalizedValidationError[] {
	const patterns = root.legacyProperties ? { legacyProperties: true, keys: propertyKeys(value) } : undefined;
	const references = patterns ? referenceSchemas(root, patterns) : root.references;
	return Value.Errors(references, schemaForValidation(schema, root, patterns), value);
}
export function checkSubschema(value: unknown, schema: Schema, root: PreparedSchema): boolean | undefined {
	if (typeof schema === "boolean") return schema;
	let compiled: CheckedSchema;
	try {
		compiled = validator(schema, root);
	} catch {
		// An unresolved branch cannot decide whether to coerce or discard a value.
		return undefined;
	}
	return compiled.Check(value);
}
