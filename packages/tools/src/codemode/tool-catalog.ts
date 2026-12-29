import {
	toolNamespaces,
	type Extension,
	type ResolvedAgent,
	type ToolNamespace,
	type ToolRegistration,
} from "@tome/agent";
import { isRecord } from "@tome/kit/json";
import type { CodemodeJsonSchema } from "@tome/codemode";
import { renderToolSample, toCodemodeIdentifier } from "@tome/codemode/declarations";
import { rankedDocuments } from "../search/rank-tools.ts";
import { CODEMODE_INTERNAL_PREFIX, MODELS_DESCRIPTION } from "./models.ts";

export const DEFAULT_CODEMODE_INLINE_BUDGET = 3000;

export function codemodeDescription(models: boolean): string {
	return [
		'JavaScript runs in a QuickJS async-function body. Send source text without JSON or Markdown fences; top-level `await` and `return` are valid. There are no Node APIs, direct file or network access, or timers.\nUse `await tools.<name>({ ...args })` for tool calls. Results follow the declaration: text or structured data. Failures reject with Error, except that a declared structured result can carry a failure without rejection. Check its fields. A finished script cancels unfinished calls.\nOn restart, execution recovers completed call results rather than repeating those calls.\nAn optional first line sets limits: `// @options: {"max_output_tokens": 10000, "timeout_ms": 60000}`',
		"Output: `text(value)`, `image(dataUrlOrImageBlock)`, and top-level `return` emit items; `exit()` stops execution. Images also get temporary-file paths when an execution environment can save them. Text items are numbered `==> text N/M <==` when there is more than one. `console.log(...)` appears after other output in `<console_output>`.\nSave JSON between calls with `store(key, value)`; retrieve it with `load(key)`.\nInspect signatures with `await api('namespace', 'tool')`, `await api({namespace})` or `await api({query, namespace?, limit?})`. Find tools through `ALL_TOOLS`, `await searchTools(query, { limit?, namespace? })`, `await describeTool(name)`, and `await describeNamespace(name)`.",
		...(models ? [MODELS_DESCRIPTION] : []),
		"The `codemode` section groups any inline signatures by namespace. Use discovery for other available tools.",
	].join("\n\n");
}
function jsonSchema(value: unknown): CodemodeJsonSchema {
	if (typeof value === "boolean" || isRecord(value)) return value;
	throw new TypeError("Tool schemas must be objects or booleans");
}
function declarationOf(tool: ToolRegistration): {
	name: string;
	description: string;
	inputSchema: CodemodeJsonSchema;
	outputSchema: CodemodeJsonSchema;
} {
	return {
		name: tool.name,
		description: tool.description,
		inputSchema: jsonSchema(tool.parameters),
		outputSchema: jsonSchema(tool.structuredOutputSchema ?? { type: "string" }),
	};
}
const sampleOf = (tool: ToolRegistration): string => renderToolSample(declarationOf(tool));
export function namespacesOf(extensions: readonly Extension[]): ReadonlyMap<string, ToolNamespace> {
	return toolNamespaces(extensions).byTool;
}
function groupedTools(extensions: readonly Extension[]) {
	const { byTool, declared } = toolNamespaces(extensions);
	return { byTool, namespaces: [...declared.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

export function codemodeSection(
	tools: readonly ToolRegistration[],
	extensions: readonly Extension[],
	budget: number,
): string | undefined {
	const { byTool, namespaces } = groupedTools(extensions);
	if (!tools.length && !namespaces.some((group) => group.pending)) return undefined;
	type Entry = { name: string; text: string; cost: number };
	type Group = { namespace: ToolNamespace | undefined; active?: boolean; entries: Entry[] };
	const ungrouped: Group = { namespace: undefined, entries: [] };
	const groups = new Map<string, Group>(namespaces.map((namespace) => [namespace.name, { namespace, entries: [] }]));
	for (const tool of tools) {
		const namespace = byTool.get(tool.name);
		const group = (namespace && groups.get(namespace.name)) ?? ungrouped;
		group.active = true;
		// A names-only client still needs namespace instructions.
		if (budget <= 0) continue;
		const id = toCodemodeIdentifier(tool.name);
		const text = `### \`${id}\`${id === tool.name ? "" : ` (\`${tool.name}\`)`}\n${sampleOf(tool).trim()}`;
		group.entries.push({ name: tool.name, text, cost: Math.ceil(text.length / 4) });
	}
	const ordered = [ungrouped, ...groups.values()];
	const selected = new Set<string>();
	let queues = ordered
		.map((group) => [...group.entries].sort((a, b) => a.cost - b.cost))
		.filter((queue) => queue.length > 0);
	while (queues.length)
		queues = queues.filter((queue) => {
			const next = queue.shift();
			if (!next || next.cost > budget) return false;
			budget -= next.cost;
			selected.add(next.name);
			return queue.length > 0;
		});
	const parts = [
		selected.size || !tools.length
			? "Tools scripts can call (`await tools.<name>(args)`):"
			: "Call with `await tools.<name>(args)`.",
	];
	if (selected.size < tools.length)
		parts.push("Find tools with `await searchTools(query)`. Check arguments with `await describeTool(name)`.");
	for (const { namespace, entries, active } of ordered) {
		if (!active && !namespace?.pending) continue;
		const visible = entries.filter((entry) => selected.has(entry.name));
		if (namespace !== undefined)
			parts.push(`## ${namespace.name}${namespace.pending ? " (connecting)" : ""}\n${namespace.description.trim()}`);
		parts.push(...visible.map((entry) => entry.text));
	}
	return parts.join("\n\n");
}

export function discoveryCatalog(agent: Pick<ResolvedAgent, "callable" | "extensions">) {
	const { byTool, namespaces: groups } = groupedTools(agent.extensions);
	const tools = agent.callable
		.filter((tool) => tool.name !== "codemode")
		.map((tool) => ({
			name: tool.name,
			jsName: toCodemodeIdentifier(tool.name),
			description: sampleOf(tool),
			...(tool.structuredOutputSchema ? { structured: true as const } : {}),
			...(tool.name.startsWith(CODEMODE_INTERNAL_PREFIX) ? { hidden: true as const } : {}),
		}));
	const namespaces = groups
		.map((namespace) => ({
			...namespace,
			tools: tools
				.filter((tool) => !tool.hidden && byTool.get(tool.name)?.name === namespace.name)
				.map((tool) => tool.name),
		}))
		.filter((group) => group.pending || group.tools.length > 0);
	return { tools, namespaces };
}

export type DiscoverySelector =
	| string
	| { readonly namespace: string }
	| { readonly query: string; readonly namespace?: string; readonly limit?: number };

type ApiCatalog = {
	readonly tools: readonly {
		readonly name: string;
		readonly jsName: string;
		readonly description: string;
		readonly hidden?: boolean;
	}[];
	readonly namespaces: readonly {
		readonly name: string;
		readonly tools: readonly string[];
		readonly description?: string;
		readonly instructions?: string;
		readonly pending?: boolean;
	}[];
};

const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

export function namespaceNamed<T extends { readonly name: string }>(groups: readonly T[], name: string): T | undefined {
	const exact = groups.find((group) => group.name === name);
	if (exact) return exact;
	const key = normalize(name);
	const matches = groups.filter(
		(group) => (key !== "" && normalize(group.name) === key) || toCodemodeIdentifier(group.name) === name,
	);
	return matches.length === 1 ? matches[0] : undefined;
}

export function rankCatalog(catalog: ApiCatalog, query: string, namespace?: string, limit = 8) {
	if (!Number.isInteger(limit) || limit <= 0) throw new TypeError("Tool search limit must be a positive integer");
	const within = namespace === undefined ? undefined : namespaceNamed(catalog.namespaces, namespace);
	if (namespace !== undefined && !within) return [];
	const metadata = new Map<string, string>();
	for (const group of within ? [within] : catalog.namespaces) {
		const text = within ? "" : [group.name, group.description, group.instructions].join(" ");
		for (const name of group.tools) metadata.set(name, text);
	}
	const documents = catalog.tools.flatMap((tool) => {
		if (tool.hidden || (within && !metadata.has(tool.name))) return [];
		return [
			{ name: tool.name, text: tool.description, jsName: tool.jsName, namespaceText: metadata.get(tool.name) ?? "" },
		];
	});
	return rankedDocuments(query, documents, limit);
}

export function describeApi(catalog: ApiCatalog, ...selectors: readonly DiscoverySelector[]): string {
	const visible = catalog.tools.filter((tool) => !tool.hidden);
	const signatures = new Set<string>();
	for (const selector of selectors) {
		if (typeof selector !== "string" && "query" in selector) {
			const name = selector.namespace;
			const group = name === undefined ? undefined : namespaceNamed(catalog.namespaces, name);
			for (const candidate of catalog.namespaces)
				if (candidate.pending && (name === undefined || group === candidate))
					signatures.add(`${candidate.name} is connecting.`);
			for (const tool of rankCatalog(catalog, selector.query, name, selector.limit)) signatures.add(tool.text);
			continue;
		}
		if (typeof selector === "string") {
			const exact = visible.find((tool) => tool.name === selector || tool.jsName === selector);
			if (exact) {
				signatures.add(exact.description);
				continue;
			}
		}
		const namespace = namespaceNamed(
			catalog.namespaces,
			typeof selector === "string" ? selector : selector.namespace,
		);
		if (namespace) {
			if (namespace.pending) signatures.add(`${namespace.name} is connecting.`);
			const members = visible.filter((tool) => namespace.tools.includes(tool.name));
			signatures.add(
				members.length > 12
					? members.map((tool) => tool.jsName).join(", ")
					: members.map((tool) => tool.description).join("\n"),
			);
			continue;
		}
		if (typeof selector !== "string") continue;
		const key = normalize(selector);
		const [first, second] = visible.filter((tool) => {
			if (normalize(tool.name) === key) return true;
			const ns = catalog.namespaces.find((item) => item.tools.includes(tool.name));
			return (
				ns !== undefined && (normalize(`${ns.name}.${tool.name}`) === key || normalize(tool.name) === `mcp${key}`)
			);
		});
		if (first && !second) signatures.add(first.description);
	}
	return [...signatures].filter(Boolean).join("\n");
}
