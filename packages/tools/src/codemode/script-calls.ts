import type { NestedToolExecutionResult } from "@tome/agent";
import type { CodemodeHostCall, CodemodeOutcome } from "@tome/codemode";
import type { JsonValue } from "@tome/spine/json";
import { rankDocuments } from "../search/rank-tools.ts";
import { describeApi, namespaceNamed, type discoveryCatalog } from "./tool-catalog.ts";
import { MODEL_CALLS } from "./models.ts";

export type Catalog = ReturnType<typeof discoveryCatalog>;
export const discoveryNames = ["api", "searchTools", "describeTool", "describeNamespace"];
export function toolOutcome(name: string, structured: boolean, result: NestedToolExecutionResult): CodemodeOutcome {
	const raw = result.structuredOutput;
	const value = structured
		? raw
		: typeof raw === "string"
			? raw
			: Array.isArray(raw)
				? raw
						.flatMap((item) =>
							typeof item === "object" && item !== null && !Array.isArray(item) && item.type === "text"
								? [item.text]
								: [],
						)
						.join("\n")
				: "";
	if (!result.isError || (structured && value !== undefined)) return { ok: true, value };
	const errors = result.diagnostics
		.filter((note) => note.severity === "error")
		.map((note) => note.message)
		.join("\n");
	return {
		ok: false,
		message: (!structured && typeof value === "string" ? value : "") || errors || `Tool ${name} failed`,
		...(value === undefined ? {} : { properties: { structuredOutput: value } }),
	};
}

export function modelCall(call: CodemodeHostCall): CodemodeHostCall {
	const tool = call.target === "global" && Object.hasOwn(MODEL_CALLS, call.name) ? MODEL_CALLS[call.name] : undefined;
	if (tool === undefined) return call;
	const [model, ctx] = Array.isArray(call.args) ? call.args : [];
	return { id: call.id, target: "tool", name: tool, args: { model: model ?? null, context: ctx ?? null } };
}

export function discover(catalog: Catalog, call: CodemodeHostCall): JsonValue | undefined {
	const args: unknown[] = Array.isArray(call.args) ? call.args : [];
	const tools = catalog.tools.filter((tool) => !tool.hidden);
	const namespaces = catalog.namespaces;
	if (call.name === "api") {
		const selectors = args.map((arg) => {
			if (typeof arg === "string") return arg;
			if (!arg || typeof arg !== "object" || !("query" in arg) || typeof arg.query !== "string")
				throw new TypeError("api() expects tool names, namespace names, or { query, namespace? }");
			const namespace = "namespace" in arg ? arg.namespace : undefined;
			if (namespace !== undefined && typeof namespace !== "string")
				throw new TypeError("api() namespace must be a string");
			return namespace === undefined ? { query: arg.query } : { query: arg.query, namespace };
		});
		return describeApi(catalog, ...selectors);
	}
	if (call.name === "describeTool") {
		if (typeof args[0] !== "string") throw new Error("describeTool() expects a tool name");
		return tools.find((tool) => tool.name === args[0] || tool.jsName === args[0])?.description;
	}
	if (call.name === "describeNamespace") {
		const name = args[0];
		if (typeof name !== "string") throw new Error("describeNamespace() expects a namespace name");
		const namespace = namespaceNamed(namespaces, name);
		return namespace === undefined
			? undefined
			: {
					name: namespace.name,
					...(namespace.pending ? { pending: true } : {}),
					...(namespace.description === undefined ? {} : { description: namespace.description }),
					...(namespace.instructions === undefined ? {} : { instructions: namespace.instructions }),
					tools: namespace.tools
						.map((toolName) => tools.find((tool) => tool.name === toolName)?.jsName)
						.filter((jsName): jsName is string => jsName !== undefined),
				};
	}
	const [query, options] = args;
	if (typeof query !== "string") throw new Error("searchTools() expects a query string");
	const option = (key: string): unknown =>
		options !== null && options !== undefined ? Reflect.get(Object(options), key) : undefined;
	const limit = option("limit") ?? 8;
	const namespace = option("namespace");
	if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) {
		throw new Error("searchTools() limit must be a positive integer");
	}
	if (namespace !== undefined && namespace !== null && typeof namespace !== "string") {
		throw new Error("searchTools() namespace must be a string");
	}
	const within = typeof namespace === "string" ? namespaceNamed(namespaces, namespace) : undefined;
	if (typeof namespace === "string" && !within) return [];
	const documents = tools.flatMap((tool) => {
		const own = namespaces.find((ns) => ns.tools.includes(tool.name));
		if (within && own !== within) return [];
		return [
			{
				name: tool.name,
				text: tool.description,
				namespaceText: own === undefined ? "" : [own.name, own.description ?? "", own.instructions ?? ""].join(" "),
			},
		];
	});
	return rankDocuments(query, documents, limit).map((name) => {
		const tool = tools.find((item) => item.name === name);
		if (!tool) throw new Error(`Unknown tool ${name}`);
		return { name: tool.jsName, description: tool.description };
	});
}
