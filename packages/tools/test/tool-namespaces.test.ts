import { createRegistry, createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	getCurrentSystemPrompt,
	type TranscriptContext,
	Type,
} from "@tome/ai";
import { expect, it } from "vitest";
import { createCodemodeExtension, discoveryCatalog, namespacesOf } from "../src/index.ts";
import { codemodeSection, describeApi } from "../src/codemode/tool-catalog.ts";
import { discover } from "../src/codemode/script-calls.ts";

it("groups a replaced tool with the extension that owns the active implementation", () => {
	const lookup = defineTool({
		name: "lookup",
		description: "Find a document",
		parameters: Type.Object({}),
		async execute() {
			return { output: [] };
		},
	});
	const archive = { name: "archive", description: "Old documents" };
	const current = { name: "current", description: "Current documents" };
	const extensions = [
		{ name: "old", namespace: archive, tools: [lookup] },
		{ name: "new", namespace: current, tools: [lookup] },
	];
	expect(namespacesOf(extensions).get("lookup")).toEqual(current);
	expect(discoveryCatalog({ extensions, callable: [lookup] }).namespaces.map((group) => group.name)).toEqual([
		"current",
	]);
	expect(discoveryCatalog({ extensions, callable: [] }).namespaces).toEqual([]);
	expect(
		discoveryCatalog({ extensions, callable: [lookup] }).namespaces.find((n) => n.name === "current")?.tools,
	).toEqual(["lookup"]);
	expect(namespacesOf([...extensions, { name: "local", tools: [lookup] }]).has("lookup")).toBe(false);
});

it("keeps enabled and connecting namespaces when tool declarations are omitted", () => {
	const lookup = defineTool({
		name: "lookup",
		description: "Find a document",
		parameters: Type.Object({}),
		async execute() {
			return { output: [] };
		},
	});
	const section = codemodeSection(
		[lookup],
		[
			{ name: "files", tools: [lookup], namespace: { name: "docs", description: "Project documents" } },
			{ name: "mail", namespace: { name: "mail", description: "Private inbox" } },
			{ name: "events", namespace: { name: "calendar", description: "Appointments", pending: true } },
		],
		0,
	);
	expect(section).toContain("await searchTools(query)");
	expect(section).toContain("await describeTool(name)");
	expect(section).toContain("Project documents");
	expect(section).toContain("calendar (connecting)");
	expect(section).not.toMatch(/Find a document|Private inbox|searchTools\(\)/);
});

it("prefers the exact group name and rejects an ambiguous spelling in discovery", () => {
	const catalog = {
		tools: [
			{ name: "read", jsName: "read", description: "Read mail" },
			{ name: "list", jsName: "list", description: "List files" },
		],
		namespaces: [
			{ name: "my_mail", tools: ["read"] },
			{ name: "myMail", tools: ["list"] },
		],
	};
	expect(describeApi(catalog, "myMail")).toBe("List files");
	expect(describeApi(catalog, { query: "list", namespace: "myMail" })).toBe("List files");
	expect(describeApi(catalog, "MYMAIL")).not.toContain("Read mail");
	expect(describeApi(catalog, { query: "read", namespace: "MYMAIL" })).not.toContain("Read mail");
});

it("scopes script discovery to the exact namespace when two names share an identifier", () => {
	const catalog = {
		tools: [
			{ name: "daily", jsName: "daily", description: "Daily report" },
			{ name: "weekly", jsName: "weekly", description: "Weekly report" },
		],
		namespaces: [
			{ name: "sales-us", description: "Daily", tools: ["daily"] },
			{ name: "sales_us", description: "Weekly", tools: ["weekly"] },
			{ name: "3d-print", pending: true, description: "Prototypes", tools: [] },
		],
	};
	const ask = (name: string, ...args: unknown[]) => discover(catalog, { id: 1, target: "global", name, args });
	expect(ask("describeNamespace", "sales_us")).toMatchObject({ name: "sales_us", tools: ["weekly"] });
	expect(ask("searchTools", "report", { namespace: "sales_us" })).toEqual([
		{ name: "weekly", description: "Weekly report" },
	]);
	expect(ask("describeNamespace", "_d_print")).toMatchObject({ name: "3d-print" });
	expect(ask("describeNamespace", "4d-print")).toBeUndefined();
	expect(ask("describeNamespace", "sales.us")).toBeUndefined();
	expect(ask("searchTools", "report", { namespace: "sales.us" })).toEqual([]);
});

it("removes script instructions when Code Mode is disabled in a conversation", async () => {
	const model = fauxProvider();
	const models = createModels();
	models.setProvider(model.provider);
	const selected = model.getModel();
	const runtime = createRuntime({
		models,
		extensions: [
			createCodemodeExtension({ models: false }),
			defineExtension({ name: "documents", namespace: { name: "docs", description: "Documents", pending: true } }),
		],
	});
	const prompts: string[] = [];
	const check = (ctx: TranscriptContext) => {
		prompts.push(getCurrentSystemPrompt(ctx.messages));
		return fauxAssistantMessage("Checked");
	};
	model.setResponses([check, check, check]);
	try {
		const conversation = await runtime.createConversation({
			agent: { model: { provider: selected.provider, modelId: selected.id } },
		});
		await conversation.prompt("What can scripts call?");
		await conversation.configure({ activeTools: [] });
		await conversation.prompt("Which tools are available now?");
		await conversation.configure({ activeTools: ["codemode"] });
		await conversation.prompt("Check again.");
		expect(prompts.map((prompt) => prompt.includes("Tools scripts can call"))).toEqual([true, false, true]);
	} finally {
		await runtime.close();
	}
});

it.each(["explicit", "qualified"])(
	"can request a connecting %s tool and receive its structured result once",
	async (mode) => {
		const model = fauxProvider();
		const models = createModels();
		models.setProvider(model.provider);
		const docs = { name: "mcp__docs", description: "Team documents", pending: true };
		const waiting = Promise.withResolvers<void>();
		const registry = createRegistry([
			createCodemodeExtension({
				models: false,
				globals: [
					{
						name: "connecting",
						async execute() {
							waiting.resolve();
							return true;
						},
					},
				],
			}),
			defineExtension({ name: "library", namespaces: [docs] }),
		]);
		const script = `
const description = await api("mcp__docs");
if (!description.includes("connecting")) throw new Error(description);
const answer = tools.MCP.Docs.FindReport({});
await connecting();
return await answer;`;
		model.setResponses([
			fauxAssistantMessage([fauxToolCall("codemode", { code: script })]),
			fauxAssistantMessage("Finished"),
		]);
		const runtime = createRuntime({ registry, models });
		let runs = 0;
		try {
			const selected = model.getModel();
			const conversation = await runtime.createConversation({
				agent: { model: { provider: selected.provider, modelId: selected.id } },
			});
			const turn = conversation.prompt("Find a report");
			await Promise.race([
				waiting.promise,
				turn.then(() => {
					throw new Error("The turn ended while the tool was connecting");
				}),
			]);
			registry.install(
				defineExtension({
					name: "library",
					...(mode === "explicit"
						? { namespace: { ...docs, pending: false } }
						: { namespaces: [{ ...docs, pending: false }] }),
					tools: [
						defineTool({
							name: "mcp__docs__find_report",
							description: "Look up a report",
							parameters: Type.Object({}),
							structuredOutputSchema: Type.Object({ pages: Type.Number() }),
							callers: ["tools"],
							async execute() {
								runs++;
								return { output: [{ type: "text", text: "report" }], structuredOutput: { pages: 7 } };
							},
						}),
					],
				}),
			);
			await turn;
			const result = (await conversation.entries({}, 20)).items.find(ToolResultEntry.is);
			expect(JSON.stringify(result?.model)).toContain("pages");
			expect(runs).toBe(1);
		} finally {
			await runtime.close();
		}
	},
);

it("only saves selected nested tool details for the host and keeps them out of script output", async () => {
	const model = fauxProvider();
	const models = createModels();
	models.setProvider(model.provider);
	const selected = model.getModel();
	model.setResponses([
		fauxAssistantMessage([
			fauxToolCall("codemode", {
				code: "return await Promise.all([tools.publish({}), tools.inspect({})])",
			}),
		]),
		fauxAssistantMessage("Done"),
	]);
	const runtime = createRuntime({
		models,
		extensions: [
			createCodemodeExtension({ models: false, includeDetails: ["publish"], previewOutput: ["publish"] }),
			defineExtension({
				name: "reports",
				tools: ["publish", "inspect"].map((name) =>
					defineTool({
						name,
						description: name,
						parameters: Type.Object({}),
						async execute() {
							return {
								output: [{ type: "text", text: name.repeat(100) }],
								details: { card: `${name}-private` },
							};
						},
					}),
				),
			}),
		],
	});
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: selected.provider, modelId: selected.id } },
		});
		await chat.prompt("Share report");
		const result = (await chat.entries({}, 20)).items.find(ToolResultEntry.is);
		const saved = JSON.stringify(result);
		expect(saved).toContain("publish-private");
		expect(saved).toContain(`"outputPreview":"${"publish".repeat(71)}..."`);
		expect(saved).not.toContain('"outputPreview":"inspect');
		expect(JSON.stringify(result)).not.toContain("inspect-private");
		expect(JSON.stringify(result?.model?.[0]?.content)).not.toContain("publish-private");
	} finally {
		await runtime.close();
	}
});

it("reports namespace membership and rejects invalid discovery filters inside scripts", async () => {
	const model = fauxProvider();
	const models = createModels();
	models.setProvider(model.provider);
	const selected = model.getModel();
	const code = `
const rejected = [];
for (const ask of [
 () => describeTool(0), () => describeNamespace(null),
 () => api({}), () => api({query:"x",namespace:0}),
 () => searchTools("x",{limit:0}), () => searchTools("x",{namespace:1}),
]) {
 try { await ask() } catch (error) { rejected.push(error.message); }
}
return {rejected, description:await describeTool("find"), group:await describeNamespace("reports")};`;
	model.setResponses([fauxAssistantMessage([fauxToolCall("codemode", { code })]), fauxAssistantMessage("Done")]);
	const runtime = createRuntime({
		models,
		extensions: [
			createCodemodeExtension({ models: false }),
			defineExtension({
				name: "library",
				namespace: { name: "reports", description: "Published reports" },
				tools: [
					defineTool({
						name: "find",
						description: "Find by title",
						parameters: Type.Object({}),
						async execute() {
							return { output: [] };
						},
					}),
				],
			}),
		],
	});
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: selected.provider, modelId: selected.id } },
		});
		await chat.prompt("Describe report tools");
		const result = (await chat.entries({}, 20)).items.find(ToolResultEntry.is);
		const output = JSON.stringify(result?.model);
		for (const text of [
			"Find by title",
			"Published reports",
			"expects a tool name",
			"expects a namespace name",
			"expects tool names",
			"api() namespace must be a string",
			"limit must be a positive integer",
			"searchTools() namespace must be a string",
		])
			expect(output).toContain(text);
	} finally {
		await runtime.close();
	}
});

it("resolves script identifiers without revealing hidden, ambiguous or unrelated pending tools", () => {
	const catalog = {
		tools: [
			{ name: "sales-export", jsName: "sales_export", description: "Export this report" },
			{ name: "hidden", jsName: "internal", description: "Export private data", hidden: true as const },
		],
		namespaces: [
			{ name: "events", tools: [], pending: true, description: "Agenda" },
			{ name: "reports", tools: ["sales-export"], description: "Analytics", instructions: "Include totals" },
		],
	};
	const ask = (name: string, ...args: unknown[]) => discover(catalog, { id: 4, target: "global", name, args });
	expect(ask("api", "sales.export")).toBe("Export this report");
	expect(ask("api", { namespace: "missing" })).toBe("");
	expect(() => ask("api", 2)).toThrow(/tool names/i);
	expect(() => ask("api", { query: "export", limit: "all" })).toThrow(/limit must be a positive integer/i);
	expect(ask("api", { query: "export" })).toBe("events is connecting.\nExport this report");
	expect(ask("api", { query: "export", namespace: "events" })).toBe("events is connecting.");
	expect(ask("api", { query: "export", namespace: "reports" })).toBe("Export this report");
	expect(ask("describeTool", "sales_export")).toBe("Export this report");
	expect(ask("describeNamespace", "reports")).toMatchObject({
		instructions: "Include totals",
		tools: ["sales_export"],
	});
	expect(ask("searchTools", "totals")).toEqual([{ name: "sales_export", description: "Export this report" }]);
	expect(() => discover(catalog, { id: 5, target: "global", name: "searchTools", args: null })).toThrow(
		"expects a query string",
	);
	catalog.tools.push({ name: "salesExport", jsName: "salesExport", description: "Older report" });
	expect(ask("api", "sales.export")).toBe("");
});

it("shows the wire name with its script identifier only when the sample fits the budget", () => {
	const daily = defineTool({
		name: "daily-report",
		description: "List entries",
		parameters: Type.Object({}),
		async execute() {
			return { output: [] };
		},
	});
	expect(codemodeSection([daily], [], 1)).not.toContain("daily-report");
	expect(codemodeSection([daily], [], 1500)).toContain("`daily_report` (`daily-report`)");
});

it("searches namespace descriptions consistently and lets a script ask for one match or a specific group", () => {
	const catalog = {
		tools: [
			{ name: "reports", jsName: "reports", description: "Print reports" },
			{ name: "fetch", jsName: "fetch", description: "Read reports" },
			{ name: "export", jsName: "export", description: "Export reports" },
		],
		namespaces: [{ name: "reports", tools: ["fetch", "export"], description: "Analytics" }],
	};
	const ask = (selector: unknown) => discover(catalog, { id: 4, target: "global", name: "api", args: [selector] });
	expect(ask({ query: "reports", namespace: "reports", limit: 1 })).toBe("Read reports");
	expect(ask({ query: "analytics" })).toBe("Read reports\nExport reports");
	expect(ask({ query: "analytics", namespace: "reports" })).toBe("");
	expect(
		discover(catalog, {
			id: 5,
			target: "global",
			name: "searchTools",
			args: ["analytics", { namespace: "reports" }],
		}),
	).toEqual([]);
	expect(ask({ namespace: "reports" })).toBe("Read reports\nExport reports");
	expect(ask("reports")).toBe("Print reports");
	expect(() => ask({ query: "reports", limit: -1 })).toThrow(/limit/);
});
