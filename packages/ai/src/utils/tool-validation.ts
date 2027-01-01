import { isRecord, isJsonValue } from "../internal/is-record.ts";
import { Type, type Static } from "typebox";
import type { TLocalizedValidationError } from "typebox/error";
import { Value } from "typebox/value";
import type { Tool, ToolCall } from "../types.ts";
import { type InputValidationOptions, type SchemaDraft, prepareInputSchema } from "../internal/input-draft.ts";
import { coerceInput } from "../internal/input-conversion.ts";
import {
	resolve,
	patternExpression,
	prepareSchema,
	schemaErrors,
	validator,
	checkSubschema,
	schemaBranch,
	type Schema,
	type SchemaNode,
	type PreparedSchema,
} from "../internal/input-schema.ts";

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
function diagnostic(error: TLocalizedValidationError, value: unknown, root: PreparedSchema): string[] {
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
					: Object.keys(Object(input)).length;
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
function errorSchema(root: PreparedSchema, pointer: string): unknown {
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
function errorPosition(error: TLocalizedValidationError, schema: PreparedSchema): number[] {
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
	const length = Math.min(a.length, b.length);
	for (let index = 0; index < length; index++) {
		const delta = Number(a[index]) - Number(b[index]);
		if (delta !== 0) return delta;
	}
	return a.length - b.length;
}
function unionTag(
	branches: Schema[],
	input: unknown,
	root: PreparedSchema,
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
	root: PreparedSchema,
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
					let failureDepth = 0;
					for (const error of failures(value, branch, root, memo, active, state))
						failureDepth = Math.max(failureDepth, diagnosticDepth(error));
					if (declared > score || (declared === score && failureDepth > depth)) {
						selected = index;
						score = declared;
						depth = failureDepth;
					}
				}
			const selectedBranch = schemaBranch(branches[selected]);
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
		root = prepareSchema(tool.parameters);
	const args = coerceInput(input, root);
	const compiled = validator(root.schema, root);
	if (compiled.Check(args)) {
		if (!isRecord(args)) throw new Error(`Validation failed for tool "${call.name}": expected an argument object`);
		return ownProperties(args, Object.prototype);
	}
	const problems = describeIssues(args, root);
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

function describeIssues(args: unknown, root: PreparedSchema) {
	const { schema } = root;
	return (
		failures(args, schema, root)
			.toSorted((a, b) => comparePosition(errorPosition(a, root), errorPosition(b, root)))
			.flatMap((error) => diagnostic(error, args, root))
			.join("\n") || "Unknown validation error"
	);
}

export type InputValidator<T> = {
	/** Check the original input strictly, even when read allows conversion. */
	check(value: unknown): value is T;
	/** Return a detached, validated value, or throw a field-level error. */
	read(value: unknown): T;
};
export type { SchemaDraft, InputValidationOptions };

/** Prepare one JSON schema and reuse its references without generating executable code. */
export function createInputValidator<const S extends object>(
	schema: S,
	options?: InputValidationOptions,
): InputValidator<Static<S>>;
export function createInputValidator(
	schema: object | boolean,
	options?: InputValidationOptions,
): InputValidator<unknown>;
export function createInputValidator(
	schema: object | boolean,
	options: InputValidationOptions = {},
): InputValidator<unknown> {
	const { coerce = false } = options;
	if (typeof coerce !== "boolean") throw new TypeError("Expected a boolean coerce option");
	const root = prepareInputSchema(schema, options);
	const strict = validator(root.schema, root);
	function inputProblem(error: unknown) {
		if (error instanceof RangeError) return "Recursive schema or input exceeds validation limits";
		if (error instanceof DOMException && error.name === "DataCloneError") return "Expected JSON input";
		throw error;
	}
	return {
		check(value): value is unknown {
			try {
				return isJsonValue(value) && strict.Check(ownProperties(structuredClone(value), null));
			} catch (error) {
				inputProblem(error);
				return false;
			}
		},
		read(value) {
			try {
				if (!isJsonValue(value)) throw new TypeError("Expected JSON input");
				const detached = ownProperties(structuredClone(value), null);
				const result = coerce ? coerceInput(detached, root) : detached;
				if (!strict.Check(result)) throw new TypeError(describeIssues(result, root));
				return ownProperties(result, Object.prototype);
			} catch (error) {
				throw new TypeError(inputProblem(error), { cause: error });
			}
		},
	};
}
