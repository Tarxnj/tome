import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { readToolSleep } from "../src/agents/tool-suspension.ts";
import { BACKGROUND_CONTEXT, withCancel } from "@tome/spine/context";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import {
	AGENT_STATE_NS,
	DEFAULT_SETTINGS,
	MemoryConversationStore,
	SqliteConversationStore,
	addToolsToAgent,
	applyAgentChange,
	compactionPolicy,
	configureAgent,
	conversationId,
	createRegistry,
	defineAgent,
	defineExtension,
	defineTool,
	invalidPark,
	renderSections,
	resolveAgent,
	section,
	wrapSection,
	wrapTool,
} from "../src/index.ts";

it("captures tool selection and model policy before awaiting storage", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	try {
		const { id } = await store.createConversation();
		const names = ["read", "read"];
		const adding = addToolsToAgent(store, id, names);
		names.push("delete");
		await adding;
		const settings = { activeTools: ["check"], model: { provider: "local", modelId: "small" } };
		const updating = configureAgent(store, id, settings);
		settings.activeTools.push("send");
		settings.model.modelId = "other";
		expect(await updating).toEqual({
			activeTools: ["check"],
			addedTools: ["read"],
			model: { provider: "local", modelId: "small" },
		});
		await addToolsToAgent(store, id, []);
		await addToolsToAgent(store, id, ["read"]);
		expect(await store.getState(id, AGENT_STATE_NS)).toEqual({
			activeTools: ["check"],
			addedTools: ["read"],
			model: { provider: "local", modelId: "small" },
		});
	} finally {
		await store.close();
	}
});

it("distinguishes clearing an override from leaving it alone", async () => {
	const previous = { instructions: "private", maxTurns: 8 };
	expect(Reflect.apply(applyAgentChange, undefined, [previous, { maxTurns: null, instructions: undefined }])).toEqual({
		instructions: "private",
	});
	expect(previous.maxTurns).toBe(8);
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		expect(await configureAgent({ updateState: async () => undefined }, id, { instructions: null })).toEqual({});
	} finally {
		await store.close();
	}
});

const read = defineTool({
	name: "read",
	description: "Read",
	parameters: Type.Object({}),
	execute: async () => ({ output: [] }),
});

it("carries blueprint policies through two tool wrappers and tolerates an absent optional target", async () => {
	const config = {
		thinkingLevel: "high",
		toolExecution: "sequential",
		steeringMode: "all",
		followUpMode: "all",
		afterFailedRun: "withdraw",
		activeTools: ["read"],
		compaction: { enabled: false, modelOverrides: { "local/fast": { enabled: true, reserveTokens: 3 } } },
	} as const;
	const blueprint = defineAgent({
		name: "one",
		...config,
		extensions: [
			defineExtension({
				name: "first",
				wraps: [
					wrapTool(read, (tool) => ({ ...tool, description: `${tool.description} first` })),
					wrapSection("extra", (section) => section),
				],
			}),
			defineExtension({
				name: "second",
				wraps: [wrapTool("read", (tool) => ({ ...tool, description: `${tool.description} second` }))],
			}),
		],
		tools: [read],
		sections: [section("label", () => "foo", { tag: false })],
	});
	const resolved = resolveAgent(blueprint.config, createRegistry(blueprint.extensions).snapshot());
	expect(resolved).toMatchObject(config);
	expect(resolved.tools.map((tool) => tool.description)).toEqual(["Read first second"]);
	expect(
		compactionPolicy(DEFAULT_SETTINGS, { provider: "local", modelId: "fast" }, resolved.compaction),
	).toMatchObject({ enabled: true, reserveTokens: 3 });
	expect(
		compactionPolicy(DEFAULT_SETTINGS, { provider: "local", modelId: "large" }, resolved.compaction).enabled,
	).toBe(false);
	expect(resolved.sections).toMatchObject([{ key: "label", tag: false }]);
});

it("reports a new prompt failure without saving it and propagates an abort during rendering", async () => {
	const report = vi.fn();
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	const input = {
		agent: resolveAgent({}, createRegistry().snapshot()),
		conversationId: conversationId(1),
		env: undefined,
		shown: {},
		getState: async () => undefined,
		readState: async () => {
			throw Error("unused");
		},
	};
	const fail = Error("section unavailable");
	const prior = new Map<string, string>();
	const partial = await renderSections(
		[
			section("offline", () => {
				throw fail;
			}),
			section("live", () => "ok", { tag: false }),
		],
		input,
		prior,
		report,
		context,
	);
	expect([...partial]).toEqual([["live", "ok"]]);
	expect(report).toHaveBeenCalledOnce();
	await expect(
		renderSections(
			[
				section("slow", () => {
					cancel(fail);
					throw fail;
				}),
			],
			input,
			prior,
			report,
			context,
		),
	).rejects.toBe(fail);
	expect(report).toHaveBeenCalledOnce();
});

it("rejects unrecognized or mixed requests from dynamically loaded tools and wrappers", () => {
	for (const [value, reason] of [
		[{ kind: "other" }, "kind"],
		[{ kind: "sleep", until: 10, output: [] }, "result field"],
	] as const)
		expect(Reflect.apply(invalidPark, undefined, [read, value, {}])).toContain(reason);
	expect(Reflect.apply(readToolSleep, undefined, [null])).toMatch(/object/);
	const snapshot = createRegistry().snapshot();
	const installed = () => [{ name: "bad", wraps: [{ kind: "bogus" }] }];
	expect(() => Reflect.apply(resolveAgent, undefined, [{}, { ...snapshot, installed }])).toThrow(/Invalid wrapper/);
	expect(() =>
		Reflect.apply(createRegistry, undefined, [[{ name: "test", wraps: [{ kind: "other", wrap: () => 0 }] }]]),
	).toThrow(/wrapper/);
});
