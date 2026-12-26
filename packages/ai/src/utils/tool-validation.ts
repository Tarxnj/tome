import { isRecord } from "../internal/is-record.ts";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { TLocalizedValidationError } from "typebox/error";
import { NextUri } from "typebox/schema";
import { Value } from "typebox/value";
import type { Tool, ToolCall } from "../types.ts";

type Schema = SchemaNode | boolean;
interface SchemaNode {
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
interface ToolSchema {
	schema: SchemaNode;
	links: Map<SchemaNode, { name: string; target: Schema }>;
	references: Record<string, Tool["parameters"]>;
	validators: WeakMap<object, CheckedSchema>;
	legacyProperties: boolean;
}
const cache = new WeakMap<object, ToolSchema>();
const conversions = new Map<string, Tool["parameters"]>([
	["string", Type.String()],
	["number", Type.Number()],
	["integer", Type.Integer()],
	["boolean", Type.Boolean()],
	["bigint", Type.BigInt()],
	["undefined", Type.Undefined()],
	["null", Type.Null()],
	["array", Type.Array(Type.Unknown())],
]);
function resolve(schema: SchemaNode, root: ToolSchema): Schema {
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
function patternExpression(source: string): RegExp {
	try {
		return new RegExp(source, "u");
	} catch {
		return new RegExp(source);
	}
}
function prepareSchema(parameters: SchemaNode): ToolSchema {
	const cached = cache.get(parameters);
	if (cached) return cached;

	const resources = new Map<string, SchemaNode>();
	const pending: { node: SchemaNode; ref: string; base: string }[] = [];
	function collect(node: SchemaNode, base: string): SchemaNode {
		const copy = { ...node };
		if (typeof node.$id === "string") {
			const id = NextUri(node.$id, base);
			if (id.hash) resources.set(id.href, copy);
			else {
				base = id.href.replace(/#$/, "");
				resources.set(base, copy);
			}
		}
		for (const anchor of [node.$anchor, node.$dynamicAnchor])
			if (typeof anchor === "string") resources.set(`${base}#${anchor}`, copy);
		if (typeof node.$ref === "string") pending.push({ node: copy, ref: node.$ref, base });
		mapSubschemas(copy, (child) => collect(child, base));
		return copy;
	}

	const base = "schema://tool/";
	const schema = collect(parameters, base);
	if (!resources.has(base)) resources.set(base, schema);
	const links: ToolSchema["links"] = new Map();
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
	const root: ToolSchema = { schema, links, references: {}, validators: new WeakMap(), legacyProperties: false };
	const patterns: PatternContext = { legacyProperties: false };
	const normalized = schemaForValidation(schema, root, patterns);
	root.references = referenceSchemas(root, patterns);
	root.legacyProperties = patterns.legacyProperties;
	if (!root.legacyProperties) root.validators.set(schema, compile(normalized, root.references));
	cache.set(parameters, root);
	return root;
}
function referenceSchemas(root: ToolSchema, patterns?: PatternContext): Record<string, Tool["parameters"]> {
	const references: ToolSchema["references"] = Object.create(null);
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
function schemaForValidation(schema: SchemaNode, root: ToolSchema, patterns?: PatternContext): Tool["parameters"] {
	const copy: Record<string, unknown> = { ...schema };
	if (typeof schema.$ref === "string") {
		const link = root.links.get(schema);
		if (!link || resolve(schema, root) === schema) return Type.Never();
		copy.$ref = link.name;
	}
	let fields: Record<string, Schema> | undefined;
	for (const keyword of ["pattern", "patternProperties"]) {
		const sources = keyword === "pattern" ? [copy.pattern] : Object.keys(schema.patternProperties ?? {});
		for (const pattern of sources) {
			if (typeof pattern !== "string") continue;
			const expression = patternExpression(pattern);
			if (expression.unicode) continue;
			// Keep legacy flags in the compiled copy without changing the caller's JSON schema.
			if (keyword === "pattern") copy.pattern = expression;
			else if (patterns) {
				patterns.legacyProperties = true;
				if (patterns.keys) {
					const names = [...patterns.keys].filter((key) => expression.test(key));
					const alternatives = names.map((key) => key.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
					let exact = names.length ? `^(?:${alternatives.join("|")})$(?![\\s\\S])` : "(?!)";
					fields ??= { ...schema.patternProperties };
					while (Object.hasOwn(fields, exact)) exact = `(?:${exact})`;
					const field = fields[pattern];
					if (field === undefined) continue;
					fields[exact] = field;
					delete fields[pattern];
					copy.patternProperties = fields;
				}
			}
		}
	}
	mapSubschemas(copy, (child) => schemaForValidation(child, root, patterns));
	return copy;
}
function mapSubschemas(copy: Record<string, unknown>, visit: (child: SchemaNode) => Tool["parameters"]): void {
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
		if (Array.isArray(child)) copy[key] = child.map((item: unknown) => (isRecord(item) ? visit(item) : item));
		else if (isRecord(child)) copy[key] = visit(child);
	}
}

function compile(schema: Tool["parameters"], references: ToolSchema["references"]): CheckedSchema {
	try {
		return Compile(references, schema);
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		// Large enum expressions can exceed the compiler's stack; the interpreter checks the same schema.
		return { Check: (value): value is unknown => Value.Check(references, schema, value) };
	}
}
function validator(schema: Tool["parameters"], root: ToolSchema): CheckedSchema {
	const old = root.validators.get(schema);
	if (old) return old;
	const compiled: CheckedSchema = root.legacyProperties
		? {
				Check: (value): value is unknown => {
					// TypeBox requires Unicode property patterns. Exact names preserve legacy UTF-16 matches for this input.
					const patterns: PatternContext = { legacyProperties: false, keys: propertyKeys(value) };
					return compile(schemaForValidation(schema, root, patterns), referenceSchemas(root, patterns)).Check(
						value,
					);
				},
			}
		: compile(schemaForValidation(schema, root), root.references);
	root.validators.set(schema, compiled);
	return compiled;
}
function schemaErrors(value: unknown, schema: SchemaNode, root: ToolSchema): TLocalizedValidationError[] {
	const patterns = root.legacyProperties ? { legacyProperties: true, keys: propertyKeys(value) } : undefined;
	const references = patterns ? referenceSchemas(root, patterns) : root.references;
	return Value.Errors(references, schemaForValidation(schema, root, patterns), value);
}
function checkSubschema(value: unknown, schema: Schema, root: ToolSchema): boolean | undefined {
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
function matches(value: unknown, type: string): boolean {
	switch (type) {
		case "number":
			return typeof value === "number";
		case "integer":
			return typeof value === "number" && Number.isInteger(value);
		case "boolean":
			return typeof value === "boolean";
		case "string":
			return typeof value === "string";
		case "null":
			return value === null;
		case "array":
			return Array.isArray(value);
		case "object":
			return typeof value === "object" && value !== null && !Array.isArray(value);
		default:
			return false;
	}
}
function primitive(value: unknown, type: string): unknown {
	if (type === "string")
		return value === null ? "" : typeof value === "number" || typeof value === "boolean" ? String(value) : value;
	if (type === "null") return value === "" || value === 0 || value === false ? null : value;
	if (type === "boolean") {
		if (value === null || value === 0 || value === "false") return false;
		if (value === 1 || value === "true") return true;
		return value;
	}
	if (type === "number" || type === "integer") {
		if (value === null) return 0;
		if (typeof value === "boolean") return Number(value);
		if (typeof value === "string" && value.trim()) {
			const parsed = Number(value);
			if (type === "integer" ? Number.isInteger(parsed) : Number.isFinite(parsed)) return parsed;
		}
	}
	return value;
}
type Transform = (value: unknown, schema: Schema) => unknown;
function arrayMembers(value: unknown[], schema: SchemaNode, transform: Transform): unknown[] {
	let result = value;
	for (let index = 0; index < value.length; index++) {
		const item = Array.isArray(schema.items)
			? (schema.items[index] ?? (typeof schema.additionalItems === "object" ? schema.additionalItems : undefined))
			: (schema.prefixItems?.[index] ?? schema.items);
		if (item && typeof item === "object") {
			const next = transform(value[index], item);
			if (!Object.is(next, result[index])) {
				if (result === value) result = value.slice();
				result[index] = next;
			}
		}
	}
	return result;
}
function objectMembers(value: unknown, schema: SchemaNode, transform: Transform): unknown {
	if (!isRecord(value)) return value;
	let object = value;
	const set = (key: string, next: unknown) => {
		if (Object.is(object[key], next)) return;
		if (object === value) object = Object.assign(Object.create(Object.getPrototypeOf(object)), object);
		Object.defineProperty(object, key, { value: next, enumerable: true, writable: true, configurable: true });
	};
	for (const [key, property] of Object.entries(schema.properties ?? {}))
		if (Object.hasOwn(object, key) && object[key] !== undefined) set(key, transform(object[key], property));
	const patterns = Object.entries(schema.patternProperties ?? {}).map(
		([pattern, property]) => [patternExpression(pattern), property] as const,
	);
	if (patterns.length || typeof schema.additionalProperties === "object")
		for (const key of Object.keys(object)) {
			if (object[key] === undefined) continue;
			let matched = Object.hasOwn(schema.properties ?? {}, key);
			for (const [pattern, property] of patterns)
				if (pattern.test(key)) {
					matched = true;
					set(key, transform(object[key], property));
				}
			if (!matched && schema.additionalProperties && typeof schema.additionalProperties === "object")
				set(key, transform(object[key], schema.additionalProperties));
		}
	return object;
}
function literal(value: unknown, expected: unknown): unknown {
	const target = conversions.get(typeof expected);
	if (!target) return value;
	const next = Value.Convert(target, value);
	return next === expected ? next : value;
}
type Conversion = { state: "active" } | { state: "complete"; value: unknown };
interface ConversionContext {
	values: Map<Schema, Map<unknown, Conversion>>;
	cycles: number;
}
function convert(
	value: unknown,
	schema: Schema,
	root: ToolSchema,
	context: ConversionContext = { values: new Map(), cycles: 0 },
): unknown {
	let values = context.values.get(schema);
	if (!values) {
		values = new Map();
		context.values.set(schema, values);
	}
	const previous = values.get(value);
	if (previous?.state === "complete") return previous.value;
	if (previous?.state === "active") {
		context.cycles++;
		return value;
	}
	values.set(value, { state: "active" });
	const cycles = context.cycles;
	try {
		const result = convertNode(value, schema, root, (input, target) => convert(input, target, root, context));
		// A result reached through an active cycle depends on that call stack and must not enter the cache.
		if (context.cycles === cycles) values.set(value, { state: "complete", value: result });
		return result;
	} finally {
		if (values.get(value)?.state === "active") values.delete(value);
	}
}
function convertNode(value: unknown, schema: Schema, root: ToolSchema, descend: Transform): unknown {
	if (!schema || typeof schema !== "object") return value;
	const visit = descend;
	if (typeof schema.$ref === "string") {
		const target = resolve(schema, root);
		return target === schema ? value : descend(value, target);
	}
	if (Object.hasOwn(schema, "const")) return literal(value, schema.const);
	if (Array.isArray(schema.enum)) {
		if (schema.enum.includes(value)) return value;
		for (const member of schema.enum) {
			const next = literal(value, member);
			if (next === member && checkSubschema(next, schema, root)) return next;
		}
		return value;
	}
	const branches = schema.anyOf ?? schema.oneOf;
	if (Array.isArray(branches)) {
		if (branches.some((branch) => checkSubschema(value, branch, root))) return objectMembers(value, schema, visit);
		for (const branch of branches) {
			const next = objectMembers(visit(value, branch), schema, visit);
			if (checkSubschema(next, schema, root)) return next;
		}
		return objectMembers(value, schema, visit);
	}
	if (Array.isArray(schema.allOf)) {
		for (const branch of schema.allOf) value = visit(value, branch);
		return objectMembers(value, schema, visit);
	}
	const type =
		schema.type ??
		(schema.properties || schema.patternProperties
			? "object"
			: schema.items !== undefined || schema.prefixItems
				? "array"
				: undefined);
	if (type === "object") return objectMembers(value, schema, visit);
	if (type === "array") {
		if (Array.isArray(value)) return arrayMembers(value, schema, visit);
		if (schema.prefixItems || Array.isArray(schema.items)) return value;
		return [schema.items && typeof schema.items === "object" ? descend(value, schema.items) : value];
	}
	const target = typeof type === "string" ? conversions.get(type) : undefined;
	return target ? Value.Convert(target, value) : value;
}
function coerceTypes(
	value: unknown,
	schema: Schema,
	root: ToolSchema,
	context: ConversionContext = { values: new Map(), cycles: 0 },
): unknown {
	if (!schema || typeof schema !== "object") return value;
	let values = context.values.get(schema);
	if (!values) {
		values = new Map();
		context.values.set(schema, values);
	}
	const cached = values.get(value);
	if (cached) {
		if (cached.state === "active") {
			context.cycles++;
			return value;
		}
		return cached.value;
	}
	values.set(value, { state: "active" });
	const cycles = context.cycles;
	try {
		let nextValue = value;
		const visit: Transform = (input, target) => coerceTypes(input, target, root, context);
		const target = root.links.get(schema)?.target;
		if (target !== undefined) nextValue = visit(nextValue, target);
		if (Array.isArray(schema.allOf)) for (const branch of schema.allOf) nextValue = visit(nextValue, branch);
		for (const branches of [schema.anyOf, schema.oneOf]) {
			if (!Array.isArray(branches) || branches.some((branch) => checkSubschema(nextValue, branch, root))) continue;
			for (const branch of branches) {
				const next = visit(nextValue, branch);
				if (checkSubschema(next, branch, root)) {
					nextValue = next;
					break;
				}
			}
		}
		const types = typeof schema.type === "string" ? [schema.type] : (schema.type ?? []);
		if (!(types.length > 1 && types.some((type) => matches(nextValue, type))))
			for (const type of types) {
				const next = primitive(nextValue, type);
				if (next !== nextValue) {
					nextValue = next;
					break;
				}
			}
		if (types.includes("array") && Array.isArray(nextValue)) nextValue = arrayMembers(nextValue, schema, visit);
		else if (types.includes("object")) nextValue = objectMembers(nextValue, schema, visit);
		if (context.cycles === cycles) values.set(value, { state: "complete", value: nextValue });
		return nextValue;
	} finally {
		if (values.get(value)?.state === "active") values.delete(value);
	}
}
function omitOptionalNulls(value: unknown, schema: Schema, root: ToolSchema): unknown {
	if (!schema || typeof schema !== "object") return value;
	const visit: Transform = (input, target) => omitOptionalNulls(input, target, root);
	if (Array.isArray(value)) return arrayMembers(value, schema, visit);
	if (!isRecord(value)) return value;
	const object = value;
	for (const [key, property] of Object.entries(schema.properties ?? {}))
		if (
			Object.hasOwn(object, key) &&
			object[key] === null &&
			!schema.required?.includes(key) &&
			(typeof property !== "object" || typeof property.$ref !== "string") &&
			checkSubschema(null, property, root) === false
		)
			delete object[key];
	return objectMembers(value, schema, visit);
}
function location(pointer: string): string {
	return pointer
		? pointer
				.slice(1)
				.split("/")
				.map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"))
				.join(".")
		: "root";
}
function receivedType(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	if (value instanceof Uint8Array) return "bytes";
	if (typeof value === "number")
		return Number.isInteger(value) ? "integer" : Number.isFinite(value) ? "number" : String(value);
	return typeof value;
}
function diagnosticDepth(error: TLocalizedValidationError): number {
	const depth = error.instancePath.split("/").length - 1;
	switch (error.keyword) {
		case "required":
		case "dependentRequired":
		case "dependencies":
		case "propertyNames":
		case "unevaluatedProperties":
		case "unevaluatedItems":
			return depth + 1;
		default:
			return depth;
	}
}
function diagnostic(error: TLocalizedValidationError, value: unknown, root: ToolSchema): string[] {
	if (error.keyword === "required")
		return error.params.requiredProperties.map((property) => {
			const pointer = `${error.instancePath}/${property.replaceAll("~", "~0").replaceAll("/", "~1")}`;
			return `  - ${location(pointer)}: missing`;
		});
	let message = error.message;
	if (error.keyword === "not" || error.keyword === "boolean") {
		const schema = errorSchema(root, error.schemaPath);
		if (typeof schema === "object" && schema !== null && "$ref" in schema && typeof schema.$ref === "string")
			message = `unresolved reference ${schema.$ref}`;
		else if (error.keyword === "not") message = "must not match the schema in not";
	}
	if (error.keyword === "type")
		message = `expected ${[error.params.type].flat().join(" or ")}, got ${receivedType(Value.Pointer.Get(value, error.instancePath))}`;
	else if (error.keyword === "boolean" && message === error.message)
		message = error.schemaPath.endsWith("/additionalProperties") ? "unknown field" : "no value is allowed here";
	else if (
		["minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties"].includes(error.keyword) &&
		"limit" in error.params
	) {
		const unit = error.keyword.endsWith("Length")
			? "characters"
			: error.keyword.endsWith("Items")
				? "items"
				: "properties";
		const minimum = error.keyword.startsWith("min");
		message = `expected at ${minimum ? "least" : "most"} ${error.params.limit} ${unit}`;
		const input = Value.Pointer.Get(value, error.instancePath);
		const size =
			typeof input === "string"
				? Array.from(input).length
				: Array.isArray(input)
					? input.length
					: Object.keys(input ?? {}).length;
		const difference = Math.abs(size - Number(error.params.limit));
		message += `, got ${size} (${difference} ${minimum ? "short" : "over"})`;
	} else if (
		["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"].includes(error.keyword) &&
		"comparison" in error.params &&
		"limit" in error.params
	)
		message = `expected ${error.params.comparison} ${error.params.limit}`;
	else if (error.keyword === "pattern") {
		const schema = errorSchema(root, error.schemaPath);
		const pattern =
			typeof schema === "object" && schema !== null && "pattern" in schema ? schema.pattern : error.params.pattern;
		message = `expected to match ${pattern}`;
	} else if (error.keyword === "format") message = `expected format ${error.params.format}`;
	else if (error.keyword === "dependentRequired" || error.keyword === "dependencies") {
		const input = Value.Pointer.Get(value, error.instancePath);
		return error.params.dependencies
			.filter((key) => typeof input !== "object" || input === null || !Object.hasOwn(input, key))
			.map(
				(key) =>
					`  - ${location(`${error.instancePath}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`)}: required when ${error.params.property} is present`,
			);
	} else if (error.keyword === "propertyNames")
		return error.params.propertyNames.map(
			(key) =>
				`  - ${location(`${error.instancePath}/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`)}: invalid property name`,
		);
	else if (error.keyword === "unevaluatedProperties")
		return error.params.unevaluatedProperties.map(
			(key) =>
				`  - ${location(`${error.instancePath}/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`)}: unknown field`,
		);
	else if (error.keyword === "unevaluatedItems")
		return error.params.unevaluatedItems.map(
			(index) => `  - ${location(`${error.instancePath}/${index}`)}: unexpected item`,
		);
	else if (error.keyword === "contains") {
		const min = error.params.minContains,
			max = error.params.maxContains;
		if (max === undefined) message = `expected at least ${min} matching ${min === 1 ? "item" : "items"}`;
		else if (min === 0) message = `expected at most ${max} matching ${max === 1 ? "item" : "items"}`;
		else message = `expected between ${min} and ${max} matching items`;
	} else if (error.keyword === "multipleOf") message = `expected a multiple of ${error.params.multipleOf}`;
	else if (error.keyword === "uniqueItems") message = "expected unique items";
	else if (error.keyword === "const") message = `expected ${JSON.stringify(error.params.allowedValue)}`;
	else if (error.keyword === "enum") {
		const allowed = error.params.allowedValues,
			json = JSON.stringify(allowed.slice(0, 20));
		message = `expected one of ${allowed.length <= 20 ? json : `${json.slice(0, -1)}, ... and ${allowed.length - 20} more]`}`;
	}
	return [`  - ${location(error.instancePath)}: ${message}`];
}

const errorKeywords = [
	"type",
	"enum",
	"const",
	"minLength",
	"maxLength",
	"pattern",
	"format",
	"minimum",
	"maximum",
	"exclusiveMinimum",
	"exclusiveMaximum",
	"multipleOf",
	"required",
	"properties",
	"patternProperties",
	"additionalProperties",
	"minProperties",
	"maxProperties",
	"items",
	"prefixItems",
	"additionalItems",
	"minItems",
	"maxItems",
	"uniqueItems",
	"contains",
	"allOf",
	"anyOf",
	"oneOf",
	"not",
	"if",
	"then",
	"else",
	"$ref",
	"unevaluatedProperties",
	"unevaluatedItems",
];
function errorSchema(root: ToolSchema, pointer: string): unknown {
	let node: unknown = root.schema;
	const keys =
		pointer === "#"
			? []
			: pointer
					.slice(2)
					.split("/")
					.map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"));
	for (let i = 0; ; i++) {
		const key = keys[i];
		if (typeof node === "object" && node !== null && !Array.isArray(node)) {
			const schema: SchemaNode = node;
			if (typeof schema.$ref === "string") node = resolve(schema, root);
		}
		if (key === undefined) return node;
		node = typeof node === "object" && node !== null ? Reflect.get(node, key) : undefined;
	}
}
function errorPosition(error: TLocalizedValidationError, schema: ToolSchema): number[] {
	const segments =
		error.schemaPath === "#"
			? []
			: error.schemaPath
					.slice(2)
					.split("/")
					.map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"));
	let fields = false;
	return [...segments, error.keyword].map((key, index) => {
		const prefix = segments.slice(0, index).map((segment) => segment.replaceAll("~", "~0").replaceAll("/", "~1"));
		const node = errorSchema(schema, index ? `#/${prefix.join("/")}` : "#");
		const keys = typeof node === "object" && node !== null ? Object.keys(node) : [];
		const position = Array.isArray(node) ? Number(key) : fields ? keys.indexOf(key) : errorKeywords.indexOf(key);
		fields = ["properties", "patternProperties", "$defs", "definitions"].includes(key);
		return position < 0 ? errorKeywords.length : position;
	});
}
function comparePosition(a: number[], b: number[]): number {
	for (const [i, left] of a.entries()) {
		const right = b[i];
		if (right === undefined) break;
		if (left !== right) return left - right;
	}
	return a.length - b.length;
}
function unionTag(
	branches: Schema[],
	input: unknown,
	root: ToolSchema,
): { key: string; values: unknown[]; index: number; actual: unknown } | undefined {
	if (typeof input !== "object" || input === null || Array.isArray(input)) return;
	const members = branches.map((branch) => (typeof branch === "object" ? resolve(branch, root) : branch));
	const first = members[0];
	if (typeof first !== "object") return;
	for (const key of Object.keys(first.properties ?? {})) {
		const values = members.map((member) => {
			const field = typeof member === "object" ? member.properties?.[key] : undefined;
			return typeof field === "object" && Object.hasOwn(field, "const") ? field.const : undefined;
		});
		if (
			values.some((value) => value === undefined || (value !== null && typeof value === "object")) ||
			new Set(values).size !== values.length
		)
			continue;
		const actual: unknown = Reflect.get(input, key);
		return { key, values, actual, index: values.indexOf(actual) };
	}
	return undefined;
}
function failures(
	value: unknown,
	schema: Schema,
	root: ToolSchema,
	memo = new Map<Schema, Map<unknown, TLocalizedValidationError[]>>(),
	active = new Map<Schema, Set<unknown>>(),
	state = { cycles: 0 },
): TLocalizedValidationError[] {
	let values = memo.get(schema);
	if (!values) {
		values = new Map();
		memo.set(schema, values);
	}
	const old = values.get(value);
	if (old) return old;
	if (typeof schema === "boolean") return Value.Errors(schema, value);
	let seen = active.get(schema);
	if (seen?.has(value)) {
		state.cycles++;
		return [];
	}
	if (!seen) {
		seen = new Set();
		active.set(schema, seen);
	}
	seen.add(value);
	const cyclesBefore = state.cycles;
	try {
		const shallow: Record<string, unknown> = { ...schema };
		for (const key of ["anyOf", "oneOf", "allOf", "if", "then", "else"]) delete shallow[key];
		for (const key of ["properties", "patternProperties"]) {
			const fields = shallow[key];
			if (Type.IsSchema(fields)) shallow[key] = Object.fromEntries(Object.keys(fields).map((key) => [key, true]));
		}
		for (const key of ["items", "prefixItems", "additionalItems", "additionalProperties"]) {
			if (Array.isArray(shallow[key])) shallow[key] = shallow[key].map(() => true);
			else if (Type.IsSchema(shallow[key]) || (key === "items" && typeof shallow[key] === "boolean"))
				shallow[key] = true;
		}
		const link = root.links.get(schema);
		const target = link && resolve(schema, root) !== schema ? link.target : schema;
		if (target !== schema) delete shallow.$ref;
		const errors = schemaErrors(value, shallow, root);
		// Validation treats an unresolved reference as a single failing schema, including its siblings.
		if (typeof schema.$ref === "string" && target === schema) return errors;
		const append = (child: Schema, input: unknown, schemaPath: string, instancePath = "") => {
			errors.push(
				...failures(input, child, root, memo, active, state).map((error) => ({
					...error,
					schemaPath: schemaPath + error.schemaPath.slice(1),
					instancePath: instancePath + error.instancePath,
				})),
			);
		};
		if (target !== schema) append(target, value, "#");
		if (typeof value === "object" && value !== null && !Array.isArray(value)) {
			const fields = schema.properties ?? {};
			for (const key of Object.keys(value)) {
				const path = key.replaceAll("~", "~0").replaceAll("/", "~1"),
					input: unknown = Reflect.get(value, key);
				if (input === undefined && !schema.required?.includes(key)) continue;
				const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
				let matched = field !== undefined;
				if (field !== undefined) append(field, input, `#/properties/${path}`, `/${path}`);
				for (const [pattern, child] of Object.entries(schema.patternProperties ?? {}))
					if (patternExpression(pattern).test(key)) {
						matched = true;
						append(
							child,
							input,
							`#/patternProperties/${pattern.replaceAll("~", "~0").replaceAll("/", "~1")}`,
							`/${path}`,
						);
					}
				if (!matched && typeof schema.additionalProperties === "object")
					append(schema.additionalProperties, input, "#/additionalProperties", `/${path}`);
			}
		}
		if (Array.isArray(value))
			for (const [index, input] of value.entries()) {
				const tuple = schema.prefixItems ?? (Array.isArray(schema.items) ? schema.items : undefined);
				const tupleItem = tuple?.[index];
				const fallbackItem = Array.isArray(schema.items)
					? Type.IsSchema(schema.additionalItems)
						? schema.additionalItems
						: undefined
					: schema.items;
				const child = tupleItem ?? fallbackItem;
				if (child !== undefined) {
					const childPath =
						tuple && index < tuple.length
							? `#/${schema.prefixItems ? "prefixItems" : "items"}/${index}`
							: Array.isArray(schema.items)
								? "#/additionalItems"
								: "#/items";
					append(child, input, childPath, `/${index}`);
				}
			}
		for (const [index, child] of (schema.allOf ?? []).entries()) append(child, value, `#/allOf/${index}`);
		for (const keyword of ["anyOf", "oneOf"] as const) {
			const branches = schema[keyword];
			if (!branches) continue;
			if (branches.length === 0) {
				errors.push(...Value.Errors({ [keyword]: [] }, value));
				continue;
			}
			const passing = branches.filter((branch) => checkSubschema(value, branch, root)).length;
			if (passing > 0) {
				if (keyword === "oneOf" && passing > 1)
					errors.push(
						...Value.Errors({ oneOf: [true, true] }, value).map((error) => ({
							...error,
							message: "matches more than one alternative",
						})),
					);
				continue;
			}
			const tag = unionTag(branches, value, root);
			if (tag?.index === -1) {
				errors.push(
					...Value.Errors({ enum: tag.values }, tag.actual).map((error) => ({
						...error,
						instancePath: `/${tag.key.replaceAll("~", "~0").replaceAll("/", "~1")}`,
					})),
				);
				continue;
			}
			let selected = tag?.index ?? 0,
				score = -1,
				depth = -1;
			if (!tag)
				for (const [index, branch] of branches.entries()) {
					const child = typeof branch === "object" ? resolve(branch, root) : branch;
					const fields = typeof child === "object" ? child.properties : undefined;
					const declared =
						fields && typeof value === "object" && value !== null
							? Object.keys(value).filter((key) => Object.hasOwn(fields, key)).length
							: 0;
					const first = failures(value, branch, root, memo, active, state)[0];
					const failureDepth = first ? diagnosticDepth(first) : 0;
					if (declared > score || (declared === score && failureDepth > depth)) {
						selected = index;
						score = declared;
						depth = failureDepth;
					}
				}
			const selectedBranch = branches[selected];
			if (selectedBranch === undefined) throw new TypeError("Invalid schema branch");
			append(selectedBranch, value, `#/${keyword}/${selected}`);
		}
		if ("if" in schema && (typeof schema.if === "boolean" || Type.IsSchema(schema.if))) {
			const matched = Boolean(checkSubschema(value, schema.if, root));
			const keyword = matched ? "then" : "else";
			const branch = schema[keyword];
			if (keyword in schema && (typeof branch === "boolean" || Type.IsSchema(branch)))
				append(branch, value, `#/${keyword}`);
		}
		// Cache only the selected branch's errors, so rejected recursive unions do not expand every alternative.
		let result = errors.filter(
			(error, index) =>
				error.keyword !== "additionalProperties" &&
				!error.schemaPath.endsWith("/propertyNames") &&
				(!["dependentRequired", "dependencies"].includes(error.keyword) ||
					errors.findIndex(
						(other) =>
							other.keyword === error.keyword &&
							other.schemaPath === error.schemaPath &&
							other.instancePath === error.instancePath,
					) === index),
		);
		const localUnevaluated = (error: TLocalizedValidationError) =>
			error.instancePath === "" &&
			(error.keyword === "unevaluatedItems" || error.keyword === "unevaluatedProperties");
		if (result.some(localUnevaluated)) {
			const earlier = result.filter((error) => !localUnevaluated(error));
			result = earlier.length ? earlier : schemaErrors(value, schema, root).filter(localUnevaluated);
		}
		if (state.cycles === cyclesBefore) values.set(value, result);
		return result;
	} finally {
		seen.delete(value);
	}
}
export function validateToolCall(tools: Tool[], call: ToolCall): Record<string, unknown> {
	const tool = tools.find((tool) => tool.name === call.name);
	if (!tool) throw new Error(`Tool "${call.name}" not found`);
	return validateToolArguments(tool, call);
}
export function validateToolArguments(tool: Tool, call: ToolCall): Record<string, unknown> {
	if (call.argumentsError) throw new Error(`Invalid arguments for tool "${call.name}": ${call.argumentsError}`);
	try {
		return checkedArguments(tool, call);
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		throw new Error(`Recursive schema or input exceeds validation limits for tool "${call.name}"`, { cause: error });
	}
}
function checkedArguments(tool: Tool, call: ToolCall): Record<string, unknown> {
	const input = ownProperties(structuredClone(call.arguments), null),
		root = prepareSchema(tool.parameters),
		schema = root.schema;
	const args = coerceTypes(convert(omitOptionalNulls(input, schema, root), schema, root), schema, root);
	const compiled = validator(schema, root);
	if (compiled.Check(args)) {
		if (!isRecord(args)) throw new Error(`Validation failed for tool "${call.name}": expected an argument object`);
		return ownProperties(args, Object.prototype);
	}
	const problems =
		failures(args, schema, root)
			.toSorted((a, b) => comparePosition(errorPosition(a, root), errorPosition(b, root)))
			.flatMap((error) => diagnostic(error, args, root))
			.join("\n") || "Unknown validation error";
	throw new Error(
		`Validation failed for tool "${call.name}":\n${problems}\n\nReceived arguments:\n${JSON.stringify(call.arguments, null, 2)}`,
	);
}

// Strip inherited methods before validation and restore the ordinary prototype afterwards.
// Shared children are valid. A back edge, unlike a second reference, cannot appear in JSON.
function ownProperties<T>(value: T, prototype: object | null, visited = new Map<object, "active" | "done">()): T {
	if (!value || typeof value !== "object") return value;
	const state = visited.get(value);
	if (state === "active") throw new Error("Circular reference in tool arguments");
	if (state === "done") return value;
	visited.set(value, "active");
	const array = Array.isArray(value);
	if (array || Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) {
		if (!array) Object.setPrototypeOf(value, prototype);
		for (const item of Object.values(value)) ownProperties(item, prototype, visited);
	}
	visited.set(value, "done");
	return value;
}
