import { isRecord } from "./is-record.ts";
import { validateCodemodeGlobals } from "./vm-execution.ts";
import { toCodemodeIdentifier, validateCodemodeToolNames } from "./identifier.ts";
import type { CodemodeJsonSchema, CodemodeTool } from "./sandbox/sandbox-types.ts";
export { toCodemodeIdentifier };
export const DEFAULT_INPUT_SCHEMA_MAX_CHARS = 16000;
export interface RenderDeclarationsOptions {
	tools?: readonly CodemodeTool[];
	globals?: readonly CodemodeTool[];
}
const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const lineBreak = /[\r\n\u2028\u2029]/g;
const keywords = [
	"minimum",
	"exclusiveMinimum",
	"maximum",
	"exclusiveMaximum",
	"multipleOf",
	"minLength",
	"maxLength",
	"pattern",
	"format",
	"minItems",
	"maxItems",
];
const lower = new Set(["minimum", "exclusiveMinimum", "minLength", "minItems"]);
const upper = new Set(["maximum", "exclusiveMaximum", "maxLength", "maxItems"]);
function union(values: string[]): string {
	return values.includes("unknown") ? "unknown" : [...new Set(values)].join(" | ") || "never";
}
function literal(value: unknown): string {
	return JSON.stringify(value) ?? "unknown";
}
function description(value: unknown): string {
	const text = isRecord(value) ? value.description : undefined;
	return typeof text === "string" ? text.trim() : "";
}
function comment(text: string | undefined, pad: string): string {
	const value = text?.trim();
	if (!value) return "";
	const lines = value.replaceAll("*/", "*\\/").split(/\r?\n/);
	return lines.length === 1
		? `${pad}/** ${lines[0]} */\n`
		: `${pad}/**\n${lines.map((line) => `${pad} *${line ? ` ${line}` : ""}`).join("\n")}\n${pad} */\n`;
}
function tags(value: unknown): string {
	if (!isRecord(value)) return "";
	const alternatives = Array.isArray(value.anyOf) ? value.anyOf : value.oneOf;
	const branches = Array.isArray(alternatives) ? alternatives.filter((v) => !isRecord(v) || v.type !== "null") : [];
	const combined = branches.length === 1 && isRecord(branches[0]) ? [value, branches[0]] : [value];
	const constraints = combined.map(
		(v): Record<string, unknown> => ({
			...v,
			...(v.exclusiveMinimum === true ? { minimum: undefined, exclusiveMinimum: v.minimum } : {}),
			...(v.exclusiveMaximum === true ? { maximum: undefined, exclusiveMaximum: v.maximum } : {}),
		}),
	);
	const output: string[] = [];
	if (constraints.some((v) => v.type === "integer" || (Array.isArray(v.type) && v.type.includes("integer"))))
		output.push("@integer");
	for (const key of keywords) {
		const all = constraints.map((v) => v[key]);
		if (lower.has(key) || upper.has(key)) {
			const nums = all.filter((v): v is number => typeof v === "number");
			if (nums.length) output.push(`@${key} ${lower.has(key) ? Math.max(...nums) : Math.min(...nums)}`);
		} else
			for (const v of new Set(all)) if (typeof v === "number" || typeof v === "string") output.push(`@${key} ${v}`);
	}
	if (constraints.some((v) => v.uniqueItems === true)) output.push("@uniqueItems");
	if (value.default !== undefined && value.default !== null) output.push(`@default ${literal(value.default)}`);
	if (value.deprecated === true) output.push("@deprecated");
	return output
		.filter((v) => v.length <= 80)
		.map((v) => v.replace(lineBreak, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`))
		.join(" ");
}
type SchemaRender = { root: unknown; path: Set<object>; remaining: number; tags: boolean };
export function resolveSchemaRef(pointer: string, root: unknown): CodemodeJsonSchema | undefined {
	if (pointer !== "#" && !pointer.startsWith("#/")) return undefined;
	let value = root;
	for (const segment of pointer === "#" ? [] : pointer.slice(2).split("/")) {
		let key: string;
		try {
			key = decodeURIComponent(segment).replaceAll("~1", "/").replaceAll("~0", "~");
		} catch {
			return undefined;
		}
		if (Array.isArray(value)) {
			if (!/^(?:0|[1-9]\d*)$/.test(key)) return undefined;
			const index = Number(key);
			if (index >= value.length || !Object.hasOwn(value, index)) return undefined;
			value = value[index];
		} else if (isRecord(value) && Object.hasOwn(value, key)) {
			value = value[key];
		} else {
			return undefined;
		}
	}
	return typeof value === "boolean" || isRecord(value) ? value : undefined;
}
function render(value: unknown, ctx: SchemaRender): string {
	if (value === false) return "never";
	if (!isRecord(value) || ctx.path.has(value)) return "unknown";
	ctx.path.add(value);
	try {
		return renderSchema(value, ctx);
	} finally {
		ctx.path.delete(value);
	}
}
function renderSchema(value: Record<string, unknown>, ctx: SchemaRender): string {
	if (typeof value.$ref === "string") {
		if (ctx.remaining === 0) return "unknown";
		const target = resolveSchemaRef(value.$ref, ctx.root);
		if (target === undefined) return "unknown";
		ctx.remaining--;
		return render(target, ctx);
	}
	if ("const" in value) return literal(value.const);
	if (Array.isArray(value.enum)) return union(value.enum.map(literal));
	const alternatives = Array.isArray(value.anyOf) ? value.anyOf : value.oneOf;
	if (Array.isArray(alternatives)) return union(alternatives.map((v) => render(v, ctx)));
	if (Array.isArray(value.allOf)) {
		const parts = value.allOf.map((v) => render(v, ctx)).filter((v) => v !== "unknown");
		return parts.map((v) => (v.includes(" | ") ? `(${v})` : v)).join(" & ") || "unknown";
	}
	const type = value.type;
	if (Array.isArray(type)) return union(type.map((type) => render({ ...value, type }, ctx)));
	switch (type) {
		case "number":
		case "integer":
			return "number";
		case "string":
		case "boolean":
		case "null":
			return type;
		case "array":
			return array(value, ctx);
		case "object":
			return properties(value, ctx);
		case undefined:
			if (
				"properties" in value ||
				"required" in value ||
				"additionalProperties" in value ||
				"patternProperties" in value
			)
				return properties(value, ctx);
			if ("items" in value || "prefixItems" in value) return array(value, ctx);
			return "unknown";
		default:
			return "unknown";
	}
}
function array(schema: Record<string, unknown>, ctx: SchemaRender): string {
	if (Array.isArray(schema.prefixItems)) {
		const minimum = typeof schema.minItems === "number" ? schema.minItems : 0;
		const members = schema.prefixItems.map((value, index) => {
			const type = render(value, ctx);
			return index < minimum ? type : `(${type})?`;
		});
		if (schema.items !== false) members.push(`...Array<${render(schema.items ?? true, ctx)}>`);
		return `[${members.join(", ")}]`;
	}
	if (schema.items !== undefined && !Array.isArray(schema.items)) return `Array<${render(schema.items, ctx)}>`;
	const tuple = Array.isArray(schema.items) ? schema.items : [];
	return tuple.length ? `[${tuple.map((v) => render(v, ctx)).join(", ")}]` : "unknown[]";
}
function properties(schema: Record<string, unknown>, ctx: SchemaRender): string {
	const props = isRecord(schema.properties) ? schema.properties : {};
	const required = new Set(
		Array.isArray(schema.required) ? schema.required.filter((name): name is string => typeof name === "string") : [],
	);
	const names = [...new Set([...Object.keys(props), ...required])].sort();
	const patterns = isRecord(schema.patternProperties) ? Object.values(schema.patternProperties) : [];
	const indexTypes = patterns.map((value) => render(value, ctx));
	const allowsExtra = schema.additionalProperties !== undefined && schema.additionalProperties !== false;
	if (!patterns.length || allowsExtra) indexTypes.push(render(schema.additionalProperties, ctx));
	const additional = union(indexTypes);
	const members = names.map((name) => {
		const type = Object.hasOwn(props, name) ? render(props[name], ctx) : additional;
		const optional = !required.has(name);
		// A TypeScript index signature covers the named fields too, including omitted optional values.
		indexTypes.push(type);
		if (optional) indexTypes.push("undefined");
		return `${identifier.test(name) ? name : JSON.stringify(name)}${optional ? "?" : ""}: ${type};`;
	});
	if (patterns.length || allowsExtra) members.push(`[key: string]: ${union(indexTypes)};`);
	else if (schema.additionalProperties === undefined && !names.length) members.push("[key: string]: unknown;");
	if (!members.length) return "{}";
	const comments = names.map((name) => {
		const lines = description(props[name])
			.split(lineBreak)
			.map((v) => v.trim())
			.filter(Boolean);
		const annotation = ctx.tags ? tags(props[name]) : "";
		return annotation ? [...lines, annotation] : lines;
	});
	if (!comments.some((v) => v.length)) return `{ ${members.join(" ")} }`;
	const rows = ["{"];
	for (const [index, member] of members.entries()) {
		const notes = comments[index];
		if (notes) rows.push(...notes.map((line) => `  // ${line}`));
		rows.push(`  ${notes ? member.replaceAll("\n", "\n  ") : member}`);
	}
	rows.push("}");
	return rows.join("\n");
}
export function schemaToType(schema: CodemodeJsonSchema, options: { maxChars?: number } = {}): string {
	const run = (withTags: boolean) => render(schema, { root: schema, path: new Set(), remaining: 32, tags: withTags });
	const text = run(true);
	if (options.maxChars === undefined || text.length <= options.maxChars) return text;
	const shorter = run(false);
	return shorter.length <= options.maxChars ? shorter : "unknown";
}
export function renderToolOutputType(schema: CodemodeJsonSchema | undefined): string {
	return schema === undefined ? "unknown" : schemaToType(schema);
}
function callable(name: string, schema: Pick<CodemodeTool, "inputSchema" | "outputSchema">, maxChars?: number) {
	const argument =
		schema.inputSchema === undefined
			? "unknown"
			: schemaToType(schema.inputSchema, maxChars === undefined ? {} : { maxChars });
	const returns =
		maxChars === undefined && schema.outputSchema === undefined
			? "unknown"
			: renderToolOutputType(schema.outputSchema);
	return `${name}(args: ${argument}): Promise<${returns}>;`;
}
export function renderToolSignature(
	tool: Pick<CodemodeTool, "name" | "inputSchema" | "outputSchema">,
	options: { inputMaxChars?: number } = {},
): string {
	return callable(toCodemodeIdentifier(tool.name), tool, options.inputMaxChars ?? DEFAULT_INPUT_SCHEMA_MAX_CHARS);
}
export function renderToolSample(
	tool: Pick<CodemodeTool, "name" | "description" | "inputSchema" | "outputSchema">,
	options: { inputMaxChars?: number } = {},
): string {
	const signature = renderToolSignature(tool, options);
	return [
		tool.description?.trim() ?? "",
		"",
		"codemode tool declaration:",
		"```ts",
		`declare const tools: { ${signature} };`,
		"```",
	].join("\n");
}
export function renderDeclarations(options: RenderDeclarationsOptions): string {
	const sections: string[] = [],
		groups = new Map<string, string[]>();
	const tools = options.tools ?? [];
	validateCodemodeToolNames(tools);
	const globals = options.globals ?? [];
	validateCodemodeGlobals(globals);
	if (tools.length)
		sections.push(
			`declare const tools: {\n${tools.map((tool) => `${comment(tool.description, "  ")}  ${renderToolSignature(tool)}`).join("\n")}\n};`,
		);
	for (const global of globals) {
		const dot = global.name.indexOf("."),
			pad = dot < 0 ? "" : "  ";
		const namespace = dot < 0 ? undefined : global.name.slice(0, dot);
		const head = dot < 0 ? `declare function ${global.name}` : global.name.slice(dot + 1);
		const signature = global.signature === undefined ? callable(head, global) : `${head + global.signature};`;
		const member = comment(global.description, pad) + pad + signature;
		if (namespace === undefined) sections.push(member);
		else {
			const group = groups.get(namespace) ?? [];
			group.push(member);
			groups.set(namespace, group);
		}
	}
	for (const [namespace, members] of groups) sections.push(`declare const ${namespace}: {\n${members.join("\n")}\n};`);
	return sections.join("\n\n");
}
