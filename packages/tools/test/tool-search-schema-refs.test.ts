import { createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { describe, expect, it } from "vitest";
import { scriptHost } from "./fixtures/script-host.ts";
import { rankDocuments } from "../src/search/rank-tools.ts";
import { describeApi } from "../src/codemode/tool-catalog.ts";
import { createToolSearchExtension, createToolSearchTool } from "../src/search/tool-search.ts";

describe("tool search schema refs", () => {
	it.each([
		Type.Record(Type.String(), Type.Object({ invoice_status: Type.String() })),
		Type.Unsafe({
			type: "object",
			additionalProperties: { $ref: "#/$defs/item" },
			$defs: { item: { type: "object", properties: { invoice_status: { type: "string" } } } },
		}),
	])("loads a deferred tool by a field in its dictionary values", async (parameters) => {
		const { checkpoint: _checkpoint, ...base } = scriptHost().makeApi();
		const tool = defineTool({
			name: "payments",
			description: "Process a batch of entries",
			deferred: true,
			parameters,
			async execute() {
				return { output: [] };
			},
		});
		const result = await createToolSearchTool().execute(
			{ query: "invoice_status" },
			{ ...base, details() {}, agent: async () => ({ ...(await base.agent()), deferred: [tool] }) },
			context,
		);
		expect(result).toMatchObject({ control: { addTools: ["payments"] } });
	});

	it.each([
		["my target", "my%20target"],
		["100%", "100%"],
		["tuple", "tuple/prefixItems/0"],
		["items", "items"],
		["prefixItems", "prefixItems"],
	])("resolves $ref for %s and avoids prototype traversal", async (key, segment) => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const field = {
			type: "object",
			properties: { quantum_flux_field: { type: "string", description: "Unique encoded definition term" } },
		};
		const tuple = key === "tuple" ? "prefixItems" : key;
		const definition = tuple === "items" || tuple === "prefixItems" ? { type: "array", [tuple]: [field] } : field;
		const deferredTool = defineTool({
			name: "encoded_ref_tool",
			description: "Tool with encoded schema ref",
			deferred: true,
			parameters: Type.Unsafe({
				type: "object",
				$defs: { [key]: definition },
				properties: {
					payload: { $ref: `#/$defs/${segment}` },
					proto: { $ref: "#/constructor" },
				},
			}),
			async execute() {
				return { output: [{ type: "text", text: "ok" }] };
			},
		});

		const ext = defineExtension({ name: "deferred", tools: [deferredTool] });
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("tool_search", { query: "quantum_flux_field" }, { id: "s1" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Found it."),
		]);

		const runtime = createRuntime({ models, extensions: [ext, createToolSearchExtension()] });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const res = await conv.prompt("Find quantum_flux_field");
			expect(res.submission.status).toBe("done");
			const entries = await conv.entries({}, 20);
			const toolResults = entries.items.filter(ToolResultEntry.is);
			const text = JSON.stringify(toolResults);
			expect(text).toContain("encoded_ref_tool");
		} finally {
			await runtime.close();
		}
	});

	it("handles direct cyclic parameter schemas in tool_search without stack overflow", async () => {
		const properties: Record<string, unknown> = {};
		const cyclic = { type: "object", properties };
		properties.self = cyclic;
		properties.nebula_token = {
			type: "string",
			description: "Direct cycle searchable field",
		};

		const cyclicTool = defineTool({
			name: "cyclic_schema_tool",
			description: "Tool with direct object cycle in parameters",
			deferred: true,
			parameters: Type.Unsafe(cyclic),
			async execute() {
				return { output: [{ type: "text", text: "ok" }] };
			},
		});

		const search = createToolSearchTool();
		const { checkpoint: _checkpoint, ...api } = scriptHost().makeApi();
		const res = await search.execute(
			{ query: "nebula_token" },
			{ ...api, details() {}, agent: async () => ({ ...(await api.agent()), deferred: [cyclicTool] }) },
			context,
		);
		expect("details" in res ? res.details : undefined).toEqual({ loaded: ["cyclic_schema_tool"] });
	});
});

it("ranks matching names first, then multilingual matches covering more of the query", () => {
	const docs = [
		{ name: "browse", text: "List cafés" },
		{ name: "find", text: "Find cafés in Montréal" },
		{ name: "maps__coffee", text: "Montréal coffee" },
	];
	expect(rankDocuments("CAFE\u0301S Montréal", docs, 2)[0]).toBe("find");
	expect(rankDocuments("coffee", [{ name: "open", text: "coffee coffee coffee" }, ...docs], 2)).toEqual([
		"maps__coffee",
		"open",
	]);
});

it("summarizes large namespaces and reveals an exact signature only when visible", () => {
	const tools = Array.from({ length: 14 }, (_, i) => ({
		name: `mcp__files__${i}`,
		jsName: `file${i}`,
		description: `signature ${i}`,
		hidden: i === 13,
	}));
	const namespaces = [{ name: "files", tools: tools.map((t) => t.name) }];
	expect(describeApi({ tools, namespaces }, "files")).toEqual(
		tools
			.slice(0, -1)
			.map((t) => t.jsName)
			.join(", "),
	);
	expect(describeApi({ tools, namespaces }, "file1", "mcp__files__1", "file13")).toEqual("signature 1");
});

it("preserves short tool names and gives an exact request priority over namespace matches", () => {
	const tools = [
		{ name: "files__open", text: "Open a file" },
		{ name: "open", text: "Display a page" },
		{ name: "help__it", text: "Device support" },
		{ name: "check_it", text: "Test a device" },
		{ name: "new_chart", text: "New chart" },
		{ name: "new-chart", text: "Another graph" },
	];
	expect(rankDocuments("IT", tools, 3)).toEqual(["help__it"]);
	expect(rankDocuments("open", tools, 1)).toEqual(["open"]);
	expect(rankDocuments("OPEN", tools, 1)).toEqual(["open"]);
	expect(rankDocuments("OPEN", tools, 2)).toEqual(["open", "files__open"]);
	expect(rankDocuments("new-chart", tools, 2)).toEqual(["new-chart", "new_chart"]);
	expect(rankDocuments("new-chart", tools, 1)).toEqual(["new-chart"]);
	expect(rankDocuments("!?", tools, 1)).toEqual([]);
	expect(rankDocuments("   ", tools, 1)).toEqual([]);
	expect(rankDocuments("files__open", tools, 0)).toEqual([]);
});

it("rejects invalid limits before listing tools and doesn't load anything for an empty catalog", async () => {
	const search = createToolSearchTool();
	const { checkpoint: _checkpoint, ...base } = scriptHost().makeApi();
	let reads = 0;
	const api = {
		...base,
		details() {},
		agent: async () => {
			reads++;
			return base.agent();
		},
	};
	await expect(search.execute({ query: "   " }, api, context)).rejects.toThrow("Enter a tool name");
	for (const limit of [0, -1, 1.5]) {
		await expect(search.execute({ query: "ledger", limit }, api, context)).rejects.toThrow("whole number");
	}
	expect(reads).toBe(0);
	const result = await search.execute({ query: "ledger", limit: 1 }, api, context);
	expect(reads).toBe(1);
	expect(result).toEqual({
		details: { loaded: [] },
		output: [{ type: "text", text: expect.stringContaining("No tools matched") }],
	});
});

it("matches inflections in a catalog with no descriptions", () => {
	const names = ["library", "branch", "class", "inbox", "match", "quiz"];
	const docs = names.map((name) => ({ name: `team__${name}`, text: "" }));
	expect(rankDocuments("libraries branches classes inboxes matches", docs, 6)).toEqual(
		docs.slice(0, 5).map((d) => d.name),
	);
});

it("finds deeply nested fields even when a tool has no description", async () => {
	const { checkpoint: _checkpoint, ...base } = scriptHost().makeApi();
	let field: object = { type: "string", description: "receipt_status" };
	for (let i = 0; i < 12000; i++) field = { type: "array", items: field };
	const api = {
		...base,
		details() {},
		agent: async () => ({
			...(await base.agent()),
			deferred: [
				{
					name: "receipts",
					execute: async () => ({ output: [] }),
					description: "",
					parameters: Type.Unsafe({ type: "object", properties: { items: field } }),
				},
			],
		}),
	};
	expect(await createToolSearchTool().execute({ query: "receipt_status" }, api, context)).toMatchObject({
		output: [{ type: "text", text: "Available on your next request\n- receipts" }],
		control: { addTools: ["receipts"] },
	});
});
