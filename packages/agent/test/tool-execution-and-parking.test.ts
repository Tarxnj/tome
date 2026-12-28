import { assertPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, ToolResultEntry, type ReportInfo } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";
import { resultText } from "../../../test/tool-result.ts";

describe("Tool execution, limits, diagnostics, structured output, and nested calls", () => {
	it("truncates directly returned and afterTool-expanded outputs and sets outputWindow only for retain=tail", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let headWindow: unknown = "unset";
		let tailWindow: unknown = "unset";

		const headTool = defineTool({
			name: "head_big",
			description: "Returns oversized output",
			parameters: Type.Object({}),
			outputLimits: { maxBytes: 20, maxLines: 100, retain: "head" },
			async execute(_args, api) {
				headWindow = api.outputWindow;
				return { output: [{ type: "text", text: "0123456789abcdefghijklmnopqrstuvwxyz" }] };
			},
		});
		const tailTool = defineTool({
			name: "tail_big",
			description: "Expanded by afterTool",
			parameters: Type.Object({}),
			outputLimits: { maxBytes: 12, maxLines: 100, retain: "tail" },
			async execute(_args, api) {
				tailWindow = api.outputWindow;
				return { output: [{ type: "text", text: "short" }] };
			},
		});

		const ext = defineExtension({
			name: "limits",
			tools: [headTool, tailTool],
			hooks: {
				afterTool(call, result) {
					if (call.name === "tail_big") {
						return { ...result, output: [{ type: "text", text: "AAAAABBBBBCCCCCDDDDD" }] };
					}
					return undefined;
				},
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("head_big", {}, { id: "h1" }), fauxToolCall("tail_big", {}, { id: "t1" })],
				{
					stopReason: "toolUse",
				},
			),
			fauxAssistantMessage("Bounded."),
		]);

		const runtime = createRuntime({ models, extensions: [ext] });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
			});
			const res = await conv.prompt("Check limits");
			expect(res.submission.status).toBe("done");
			expect(headWindow).toBeUndefined();
			expect(tailWindow).toBeDefined();

			const entries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(entries).toHaveLength(2);
			const h1 = resultText(entries[0]);
			expect(h1).toContain("0123456789abcdefghij");
			expect(h1).not.toContain("uvwxyz");
			expect(h1).toContain("[warn] Output truncated to its beginning:");

			const t1 = resultText(entries[1]);
			expect(t1).toContain("BBCCCCCDDDDD");
			expect(t1).not.toContain("AAAAA");
			expect(t1).toContain("[warn] Output truncated to its end:");
		} finally {
			await runtime.close();
		}
	});

	it("validates structuredOutputSchema strictly, strips invalid payloads, records nested usage, supports wait=false, and uses structural replay equality", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const reported: { error: unknown; info: ReportInfo }[] = [];

		let childStarted = 0;
		let childAborted = false;
		const childRunning = Promise.withResolvers<void>();

		const strictTool = defineTool({
			name: "strict_nested",
			description: "Declares structured output",
			parameters: Type.Object({
				mode: Type.String(),
				a: Type.Optional(Type.Number()),
				b: Type.Optional(Type.Number()),
			}),
			structuredOutputSchema: Type.Object({ count: Type.Number(), "path/to~item": Type.Optional(Type.Number()) }),
			callers: ["model", "tools"],
			replay: "safe",
			// @ts-expect-error A JavaScript plugin can return a malformed count despite its declared schema.
			async execute({ mode }) {
				if (mode === "ok") {
					return {
						structuredOutput: { count: 3 },
						usage: {
							input: 10,
							output: 5,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 15,
							cost: { input: 0.01, output: 0.02, cacheRead: 0, cacheWrite: 0, total: 0.03 },
						},
					};
				}
				if (mode === "missing") return { output: [{ type: "text", text: "forgot structured" }] };
				return { structuredOutput: { count: 1, "path/to~item": "not-a-number" } };
			},
		});

		const undeclaredTool = defineTool({
			name: "undeclared",
			description: "No structuredOutputSchema",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "ok" }], structuredOutput: { oops: true } };
			},
		});

		const sleeperTool = defineTool({
			name: "bg_sleep",
			description: "Sleeps until cancelled",
			parameters: Type.Object({ tag: Type.String() }),
			callers: ["tools"],
			async execute(_args, api) {
				childStarted++;
				childRunning.resolve();
				if (api.signal.aborted) {
					childAborted = true;
					return { output: [{ type: "text", text: "aborted" }] };
				}
				await new Promise<void>((resolve) => {
					const t = setTimeout(resolve, 10_000);
					api.signal.addEventListener(
						"abort",
						() => {
							childAborted = true;
							clearTimeout(t);
							resolve();
						},
						{ once: true },
					);
				});
				return { output: [{ type: "text", text: "woke" }] };
			},
		});

		let observedNested: Record<string, unknown> = {};
		const driverTool = defineTool({
			name: "driver",
			description: "Calls nested tools",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api, ctx) {
				const ok1 = await api.executeTool("strict_nested", { mode: "ok", a: 1, b: 2 }, ctx, { key: "k-ok" });
				const okReplay = await api.executeTool("strict_nested", { b: 2, a: 1, mode: "ok" }, ctx, { key: "k-ok" });
				const bad = await api.executeTool("strict_nested", { mode: "bad" }, ctx, { key: "k-bad" });
				const missing = await api.executeTool("strict_nested", { mode: "missing" }, ctx, { key: "k-miss" });
				const bg1 = await api.executeTool("strict_nested", { mode: "ok" }, ctx, { key: "k-bg", wait: false });
				const bgRes = await bg1.result(ctx);
				await api.executeTool("bg_sleep", { tag: "orphan" }, ctx, { key: "k-sleep", wait: false });
				await childRunning.promise;
				observedNested = {
					ok1: ok1.structuredOutput,
					okReplay: okReplay.structuredOutput,
					badIsError: bad.isError,
					badPath: bad.diagnostics[0]?.message,
					badHasStructured: bad.structuredOutput !== undefined,
					missingIsError: missing.isError,
					bgCount: (bgRes.structuredOutput as { count?: number } | undefined)?.count,
				};
				return { output: [{ type: "text", text: "driver-done" }] };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("driver", {}, { id: "d1" }), fauxToolCall("undeclared", {}, { id: "u1" })],
				{
					stopReason: "toolUse",
				},
			),
			fauxAssistantMessage("Done."),
		]);

		const runtime = createRuntime({
			models,
			extensions: [
				defineExtension({ name: "nested", tools: [strictTool, undeclaredTool, sleeperTool, driverTool] }),
			],
			onReport(error, info) {
				reported.push({ error, info });
			},
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
			});
			const res = await conv.prompt("Run driver");
			expect(res.submission.status).toBe("done");
			expect(observedNested).toEqual({
				ok1: { count: 3 },
				okReplay: { count: 3 },
				badIsError: true,
				badPath: expect.stringContaining("path/to~item"),
				badHasStructured: false,
				missingIsError: true,
				bgCount: 3,
			});
			expect(childStarted).toBe(1);
			expect(childAborted).toBe(true);
			expect(reported.some((r) => String(r.error).includes("declares no structuredOutputSchema"))).toBe(true);

			const usage = await conv.usage();
			expect(usage.tools.strict_nested?.totalTokens).toBe(30);
		} finally {
			await runtime.close();
		}
	});

	it("runs afterTool on gate rejections and requires all tools for tool-level terminate", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const afterToolSeen: string[] = [];

		const termTool = defineTool({
			name: "term_one",
			description: "Sets terminate=true",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				return { output: [{ type: "text", text: "term" }], control: { terminate: true } };
			},
		});
		const normalTool = defineTool({
			name: "keep_going",
			description: "Does not terminate",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				return { output: [{ type: "text", text: "normal" }] };
			},
		});
		const blockedTool = defineTool({
			name: "blocked_tool",
			description: "Blocked by beforeTool",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "never" }] };
			},
		});

		const ext = defineExtension({
			name: "hooks-test",
			tools: [termTool, normalTool, blockedTool],
			hooks: {
				beforeTool(call) {
					if (call.name === "blocked_tool") return { kind: "block", reason: "No access" };
					return undefined;
				},
				afterTool(call) {
					afterToolSeen.push(call.name);
					return undefined;
				},
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("term_one", {}, { id: "c1" }),
					fauxToolCall("keep_going", {}, { id: "c2" }),
					fauxToolCall("blocked_tool", {}, { id: "c3" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Finished after both turns."),
		]);

		const runtime = createRuntime({
			models,
			extensions: [ext],
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
			});
			const res = await conv.prompt("Run hook and terminate checks");
			expect(res.submission.status).toBe("done");
			expect(scripted.state.callCount).toBe(2);
			expect(afterToolSeen).toEqual(["term_one", "keep_going", "blocked_tool"]);
		} finally {
			await runtime.close();
		}
	});

	it("cancels unsafe parked tools with checkpoint when post-wake execution is interrupted", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let wakeExecutions = 0;
		let cancelledCheckpoint: unknown;
		const wakeStarted = Promise.withResolvers<void>();

		const unsafeParked = defineTool({
			name: "unsafe_parked",
			description: "Unsafe tool that parks then gets interrupted mid-wake",
			parameters: Type.Object({}),
			replay: "unsafe",
			async execute(_args, api) {
				if (!api.wake) {
					return { kind: "sleep", signals: [{ signal: "go", key: "2" }], checkpoint: { resource: "lock-9" } };
				}
				wakeExecutions++;
				wakeStarted.resolve();
				await new Promise<void>((_, reject) => {
					api.signal.addEventListener("abort", () => reject(api.signal.reason ?? new Error("Worker killed")), {
						once: true,
					});
				});
				return { output: [{ type: "text", text: "unreachable" }] };
			},
			async cancel(_args, api) {
				cancelledCheckpoint = api.checkpoint;
			},
		});

		const runtime = createRuntime({
			models,
			store,
			extensions: [defineExtension({ name: "unsafe-crash", tools: [unsafeParked] })],
			ownsStore: true,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const [assistant] = await store.appendEntries(conv.id, [
				{
					kind: "tome.assistant",
					model: [
						fauxAssistantMessage([fauxToolCall("unsafe_parked", {}, { id: "c-u" })], { stopReason: "toolUse" }),
					],
				},
			]);

			const { createAgentActivities } = await import("../src/activities/index.ts");
			const { activities, close } = createAgentActivities({
				store,
				stream: runtime.stream,
				models: () => models,
				registry: runtime.registry,
			});
			try {
				assertPresent(assistant);
				const initial = await activities["tool.exec"](
					{
						conversationId: conv.id,
						assistantEntryId: assistant.id,
						callId: "c-u",
						args: {},
					},
					{
						runId: "run:unsafe-wake",
						stepKey: "turn:0:tool:c-u:exec:0",
						attempt: 1,
						signal: new AbortController().signal,
						heartbeat() {},
					},
				);
				expect(initial.kind).toBe("park_sleep");
				if (initial.kind !== "park_sleep") return;

				const wakeInput = {
					conversationId: conv.id,
					assistantEntryId: assistant.id,
					callId: "c-u",
					args: {},
					...(initial.checkpoint !== undefined && { checkpoint: initial.checkpoint }),
					wake: { kind: "signal" as const, signal: "go", key: "2", value: { ok: true } },
				};

				const ctrl1 = new AbortController();
				const wakeAttempt1 = activities["tool.exec"](wakeInput, {
					runId: "run:unsafe-wake",
					stepKey: "turn:0:tool:c-u:exec:1",
					attempt: 1,
					signal: ctrl1.signal,
					heartbeat() {},
				});
				await wakeStarted.promise;
				ctrl1.abort(new Error("Simulated abrupt worker crash during wake"));
				await expect(wakeAttempt1).rejects.toThrow();
				expect(wakeExecutions).toBe(1);

				const wakeAttempt2 = await activities["tool.exec"](wakeInput, {
					runId: "run:unsafe-wake",
					stepKey: "turn:0:tool:c-u:exec:1",
					attempt: 2,
					signal: new AbortController().signal,
					heartbeat() {},
				});
				expect(wakeAttempt2.kind).toBe("done");
				expect(wakeExecutions).toBe(1);
				expect(cancelledCheckpoint).toEqual({ resource: "lock-9" });

				const entries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
				expect(entries).toHaveLength(1);
				expect(resultText(entries[0])).toContain("was interrupted during a previous attempt");
				expect(resultText(entries[0])).toContain("Verify the outcome before retrying");
			} finally {
				await close();
			}
		} finally {
			await runtime.close();
		}
	});
});
