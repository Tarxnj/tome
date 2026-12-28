import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import {
	createRegistry,
	createRuntime,
	resolveSettings,
	defineExtension,
	defineTool,
	section,
	ToolResultEntry,
	wrapTool,
	type AgentStreamEvent,
	type ReportInfo,
} from "../src/index.ts";
import { resultText } from "../../../test/tool-result.ts";

describe("Settings, retry backoff cap, registry validation, wrap isolation, and compaction", () => {
	it.each([NaN, Infinity, -1, 1.5])("rejects unusable retry limits (%s) before a turn starts", (maxRetries) => {
		expect(() => resolveSettings({ retry: { maxRetries } })).toThrow(/maxRetries/);
	});

	it("enforces settings.retry.maxDelayMs cap, validates registry and configureAgent, isolates throwing wraps, and resolves overrides and deferred callable tools", async () => {
		const dummy = defineTool({
			name: "dup",
			description: "First",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "1" }] };
			},
		});
		expect(() => createRegistry([defineExtension({ name: "bad1", tools: [dummy, dummy] })])).toThrow(
			/two tools named/,
		);
		expect(() =>
			createRegistry([defineExtension({ name: "bad2", sections: [section("instructions", () => "x")] })]),
		).toThrow(/reserved/);
		expect(() =>
			createRegistry([defineExtension({ name: "bad3", sections: [section("Bad Key!", () => "x")] })]),
		).toThrow(/must match/);

		const baseTool = defineTool({
			name: "shared",
			description: "Original",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "v1" }] };
			},
		});
		const overrideTool = defineTool({
			name: "shared",
			description: "Override",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "v2" }] };
			},
		});
		const brokenTarget = defineTool({
			name: "fragile",
			description: "Fragile",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "ok" }] };
			},
		});
		const hiddenTool = defineTool({
			name: "secret_lookup",
			description: "Find secret records by id",
			parameters: Type.Object({ id: Type.String() }),
			deferred: true,
			async execute({ id }) {
				return { output: [{ type: "text", text: `secret:${id}` }] };
			},
		});

		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const reported: { error: unknown; info: ReportInfo }[] = [];
		const retryDelays: number[] = [];
		let nowMs = 10_000;

		scripted.setResponses([
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" }),
			fauxAssistantMessage([fauxToolCall("shared", {}, { id: "s1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("All verified."),
		]);

		const runtime = createRuntime({
			models,
			now: () => nowMs,
			settings: { retry: { enabled: true, maxRetries: 2, baseDelayMs: 5_000, maxDelayMs: 25 } },
			onReport(error, info) {
				reported.push({ error, info });
			},
			extensions: [
				defineExtension({ name: "ext1", tools: [baseTool, brokenTarget, hiddenTool] }),
				defineExtension({
					name: "ext2",
					tools: [overrideTool],
					wraps: [
						wrapTool("fragile", () => {
							throw new Error("wrap exploded");
						}),
					],
				}),
			],
		});

		runtime.subscribe((event: AgentStreamEvent) => {
			if (event.type === "retry_scheduled") {
				retryDelays.push(event.retryAt - nowMs);
				nowMs = event.retryAt + 1;
			}
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, cwd: "/tmp/work" },
			});
			await expect(conv.configure({ maxTurns: 0 })).rejects.toThrow(RangeError);
			await expect(conv.configure({ compaction: { keepRecentTokens: -1 } })).rejects.toThrow(RangeError);
			await expect(
				conv.configure({ compaction: { modelOverrides: { specialist: { reserveTokens: -1 } } } }),
			).rejects.toThrow(/reserveTokens/);

			const agent = await conv.agent();
			expect(agent.cwd).toBe("/tmp/work");
			expect(agent.tools.some((t) => t.name === "fragile")).toBe(false);
			expect(agent.tools.some((t) => t.name === "secret_lookup")).toBe(false);
			expect(agent.callable.some((t) => t.name === "secret_lookup")).toBe(true);
			expect(reported.some((r) => String(r.error).includes("wrap exploded"))).toBe(true);

			const res = await conv.prompt("Test retry cap and tool override");
			expect(res.submission.status).toBe("done");
			expect(retryDelays).toEqual([25]);

			const entry = expectPresent((await conv.entries({}, 50)).items.filter(ToolResultEntry.is)[0]);
			expect(resultText(entry)).toBe("v2");
		} finally {
			await runtime.close();
		}
	});

	it("queues manual compaction with the configured output limit, no deferral and no cache", async () => {
		const scripted = fauxProvider({ deferred: { pendingFetches: 1, pollAfterMs: 5 } });
		type StreamArgs = Parameters<typeof scripted.provider.streamSimple>;
		const capturedRequests: { messages: StreamArgs[1]["messages"]; options: StreamArgs[2] }[] = [];
		const baseStreamSimple = scripted.provider.streamSimple.bind(scripted.provider);
		const spyProvider: typeof scripted.provider = {
			...scripted.provider,
			streamSimple(m, ctx, opts) {
				capturedRequests.push({ messages: ctx.messages, options: { ...opts } });
				return baseStreamSimple(m, ctx, opts);
			},
		};
		const models = createModels();
		models.setProvider(spyProvider);
		const model = scripted.getModel();

		const gate = Promise.withResolvers<void>();
		const toolStarted = Promise.withResolvers<void>();
		const holdTool = defineTool({
			name: "hold",
			description: "Holds turn open",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				toolStarted.resolve();
				await gate.promise;
				return { output: [{ type: "text", text: `huge:${"Z".repeat(4000)}` }] };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage("Initial response."),
			fauxAssistantMessage([fauxToolCall("hold", {}, { id: "h-1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("## Goal\nQueued manual summary."),
			fauxAssistantMessage("Finished after hold."),
		]);

		const runtime = createRuntime({
			models,
			settings: { stream: { deferred: true, maxTokens: 3200 } },
			extensions: [defineExtension({ name: "hold", tools: [holdTool] })],
		});

		try {
			const noModelConv = await runtime.createConversation();
			const noModelCompact = await noModelConv.compact();
			expect(noModelCompact.status).toBe("completed");
			if (noModelCompact.status === "completed") {
				expect(noModelCompact.value.status).toBe("failed");
				expect(noModelCompact.value.error).toContain("No model");
			}

			const conv = await runtime.createConversation({
				agent: {
					model: { provider: model.provider, modelId: model.id },
					compaction: { keepRecentTokens: 1, reserveTokens: 2000 },
				},
			});
			await conv.prompt("Establish history");

			const activeHandle = await conv.submit({ type: "input", content: "Hold open" });
			await toolStarted.promise;

			const compactOutcome = await conv.compact("Preserve hold state");
			expect(compactOutcome.status).toBe("completed");
			if (compactOutcome.status === "completed") {
				expect(compactOutcome.value.status).toBe("queued");
				expect(compactOutcome.value.submissionId).toBeDefined();
			}

			const compactReq = capturedRequests.find((r) => r.options?.cacheRetention === "none");
			if (!compactReq?.options) throw new Error("Missing compaction request");
			expect(compactReq.options.deferred).toBeUndefined();
			expect(compactReq.options.maxTokens).toBe(3200);
			expect(compactReq.messages).toHaveLength(2);
			const user = compactReq.messages[1];
			if (user?.role !== "user") throw new Error("Expected a user message");
			const first = user.content[0];
			if (!first || typeof first === "string" || first.type !== "text") throw new Error("Expected text");
			const userText = first.text;
			expect(userText).toContain("<conversation>");
			expect(userText).toContain("[User]: Establish history");
			expect(userText).toContain("Additional focus: Preserve hold state");

			gate.resolve();
			const settled = await activeHandle.wait();
			expect(settled.status).toBe("done");
		} finally {
			await runtime.close();
		}
	});
});

it("lets the first compaction decision decline or replace a summary without calling a model", async () => {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const calls: string[] = [];
	scripted.setResponses([fauxAssistantMessage("Current work.")]);
	const runtime = createRuntime({
		models,
		extensions: [
			defineExtension({
				name: "local",
				hooks: {
					beforeCompact(input) {
						calls.push(input.instructions ?? "missing");
						if (input.instructions === "keep") return { kind: "decline" };
						return { kind: "summary", summary: "Only retain the deadline." };
					},
				},
			}),
			defineExtension({
				name: "fallback",
				hooks: {
					beforeCompact() {
						calls.push("unexpected");
						return { kind: "decline" };
					},
				},
			}),
		],
	});
	try {
		const conv = await runtime.createConversation({
			agent: {
				model: { provider: model.provider, modelId: model.id },
				compaction: { keepRecentTokens: 1 },
			},
		});
		await expect(conv.compact()).resolves.toMatchObject({ value: { status: "skipped" } });
		await conv.prompt("Finish tomorrow");
		const entries = async () => (await conv.entries({ order: "ascending" })).items;
		const before = await entries();
		await expect(conv.compact("keep")).resolves.toMatchObject({ value: { status: "skipped" } });
		expect(await entries()).toEqual(before);
		await expect(conv.compact("shorten")).resolves.toMatchObject({ value: { status: "compacted" } });
		expect(JSON.stringify(await entries())).toContain("Only retain the deadline.");
		expect(calls).toEqual(["keep", "shorten"]);
	} finally {
		await runtime.close();
	}
});

it("keeps the existing transcript when summaries are incomplete, empty or contain a tool call", async () => {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	scripted.setResponses([
		fauxAssistantMessage("Existing reply"),
		fauxAssistantMessage("partial", { stopReason: "length" }),
		fauxAssistantMessage("    "),
		fauxAssistantMessage([fauxToolCall("send", { text: "ignore" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Useful recap"),
	]);
	const runtime = createRuntime({ models });
	try {
		const conversation = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id }, compaction: { keepRecentTokens: 1 } },
		});
		await conversation.prompt("Do not drop the context");
		const entries = async () => (await conversation.entries({ order: "ascending" })).items;
		const before = await entries();
		for (const issue of ["token limit", "no text", "call a tool"]) {
			await expect(conversation.compact()).resolves.toMatchObject({
				status: "completed",
				value: { status: "failed", error: expect.stringContaining(issue) },
			});
			expect(await entries()).toEqual(before);
		}
		await expect(conversation.compact()).resolves.toMatchObject({
			status: "completed",
			value: { status: "compacted" },
		});
	} finally {
		await runtime.close();
	}
});
