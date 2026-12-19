import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import {
	createRuntime,
	defineAgent,
	defineExtension,
	defineTool,
	InProcessEngine,
	ReplayTestEngine,
	ToolResultEntry,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

describe("Agent tool boundaries", () => {
	it("filters active and deferred tools from the resolved callable set", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let secretRan = 0;
		const allowedTool = defineTool({
			name: "safe_read",
			description: "Allowed tool",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "safe" }] };
			},
		});
		const blockedTool = defineTool({
			name: "dangerous_shell",
			description: "Disallowed tool",
			parameters: Type.Object({}),
			async execute() {
				secretRan++;
				return { output: [{ type: "text", text: "pwned" }] };
			},
		});
		const deferredTool = defineTool({
			name: "locked_admin",
			description: "Deferred tool",
			parameters: Type.Object({}),
			deferred: true,
			async execute() {
				secretRan++;
				return { output: [{ type: "text", text: "admin" }] };
			},
		});

		const runtime = createRuntime({
			models,
			extensions: [defineExtension({ name: "ops", tools: [allowedTool, blockedTool, deferredTool] })],
		});

		try {
			const conv = await runtime.createConversation({
				agent: {
					model: { provider: model.provider, modelId: model.id },
					activeTools: ["safe_read"],
				},
			});
			const resolved = await conv.agent();
			expect(resolved.tools.map((t) => t.name)).toEqual(["safe_read"]);
			expect(resolved.callable.map((t) => t.name)).toEqual(["safe_read"]);
			expect(secretRan).toBe(0);
		} finally {
			await runtime.close();
		}
	});

	it("isolates extensions and hooks between defineAgent blueprints on a shared runtime", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let shellHookFired = 0;
		const shellTool = defineTool({
			name: "run_shell",
			description: "Shell",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "ok" }] };
			},
		});

		const readOnlyAgent = defineAgent({
			name: "reader",
			model: { provider: model.provider, modelId: model.id },
			instructions: "Read only.",
		});
		const shellAgent = defineAgent({
			name: "builder",
			model: { provider: model.provider, modelId: model.id },
			tools: [shellTool],
			hooks: {
				beforeRequest() {
					shellHookFired++;
					return undefined;
				},
			},
		});

		scripted.setResponses([fauxAssistantMessage("Reader answered cleanly.")]);

		const runtime = createRuntime({ models });
		try {
			const readerConv = await runtime.fromAgent(readOnlyAgent);
			const builderConv = await runtime.fromAgent(shellAgent);

			expect((await readerConv.agent()).tools).toEqual([]);
			expect((await builderConv.agent()).tools.map((t) => t.name)).toEqual(["run_shell"]);

			const res = await readerConv.prompt("Say hi");
			expect(res.submission.status).toBe("done");
			expect(shellHookFired).toBe(0);
		} finally {
			await runtime.close();
		}
	});

	it("parallel parked tools both run tool.cancel() cleanly under scoped nonCancellable signals", async () => {
		for (const engine of [new InProcessEngine(), new ReplayTestEngine({ replayOnEveryStep: true })]) {
			const store = await openNodeSqliteStore(":memory:");
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const cancelled: string[] = [];
			let parkedCount = 0;
			const bothParked = Promise.withResolvers<void>();

			const parkTool = defineTool({
				name: "park_job",
				description: "Parks until cancelled",
				parameters: Type.Object({ id: Type.String() }),
				executionMode: "parallel",
				replay: "safe",
				async execute({ id }) {
					return {
						kind: "sleep",
						signals: [{ signal: "job.done", key: id }],
						checkpoint: { jobId: id },
					};
				},
				async cancel({ id }) {
					await new Promise((r) => setTimeout(r, id === "a" ? 5 : 15));
					cancelled.push(id);
				},
			});

			scripted.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("park_job", { id: "a" }, { id: "c-a" }),
						fauxToolCall("park_job", { id: "b" }, { id: "c-b" }),
					],
					{ stopReason: "toolUse" },
				),
			]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				extensions: [defineExtension({ name: "jobs", tools: [parkTool] })],
				ownsEngine: true,
				ownsStore: true,
			});

			runtime.subscribe((event) => {
				if (event.type === "tool_parked") {
					parkedCount++;
					if (parkedCount >= 2) bothParked.resolve();
				}
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "parallel" },
				});
				const handle = await conv.submit({ type: "input", content: "Start two parallel jobs" });
				await bothParked.promise;
				await conv.abort("cancel both");
				const settled = await handle.wait();
				expect(settled.status).toBe("unanswered");
				expect([...cancelled].sort()).toEqual(["a", "b"]);
				expect(await store.getActiveRun(conv.id)).toBeUndefined();
			} finally {
				await runtime.close();
			}
		}
	});

	it("beforeTool gate receives wake payload and survives crash after consumeSignal commit", async () => {
		const replayEngine = new ReplayTestEngine({ replayOnEveryStep: true });
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let observedApprover: unknown;
		const deploy = defineTool({
			name: "ship",
			description: "Ship release",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				return { output: [{ type: "text", text: "shipped" }] };
			},
		});

		const gateExt = defineExtension({
			name: "gate",
			tools: [deploy],
			hooks: {
				beforeTool(call, api) {
					if (api.wake?.kind === "signal") {
						observedApprover = api.wake.value;
						return { kind: "allow" };
					}
					return { kind: "sleep", sleep: { signals: [{ signal: "approve", key: call.id }] } };
				},
			},
		});

		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("ship", {}, { id: "c-ship" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Release shipped."),
		]);

		const runtime = createRuntime({
			models,
			engine: replayEngine,
			store,
			extensions: [gateExt],
			ownsEngine: true,
			ownsStore: true,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Ship it" });
			const runId = expectPresent(handle.runId);
			replayEngine.injectCrashAfterActivityOnce(runId, "turn:0:tool:c-ship:gate-wait:0:check");
			await runtime.sendSignal(runId, "approve", "c-ship", { approver: "dana" });

			const settled = await handle.wait();
			expect(settled.status).toBe("done");
			expect(observedApprover).toEqual({ approver: "dana" });
		} finally {
			await runtime.close();
		}
	});

	it("rejects empty sleep gates/parks and normalizes empty/duplicate tool call IDs", async () => {
		const replayEngine = new ReplayTestEngine({ replayOnEveryStep: true });
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const echoTool = defineTool({
			name: "echo",
			description: "Echo value",
			parameters: Type.Object({ v: Type.String() }),
			replay: "safe",
			async execute({ v }) {
				return { output: [{ type: "text", text: v }] };
			},
		});
		const badParkTool = defineTool({
			name: "bad_park",
			description: "Returns empty sleep park",
			parameters: Type.Object({}),
			async execute() {
				return { kind: "sleep" };
			},
		});
		const badGateTool = defineTool({
			name: "bad_gate",
			description: "Blocked by empty sleep gate",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "never" }] };
			},
		});

		const ext = defineExtension({
			name: "edge",
			tools: [echoTool, badParkTool, badGateTool],
			hooks: {
				beforeTool(call) {
					if (call.name === "bad_gate") return { kind: "sleep", sleep: {} };
					return undefined;
				},
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[
					{ type: "toolCall", id: "", name: "echo", arguments: { v: "first" } },
					{ type: "toolCall", id: "", name: "echo", arguments: { v: "second" } },
					fauxToolCall("bad_park", {}, { id: "c-bad-park" }),
					fauxToolCall("bad_gate", {}, { id: "c-bad-gate" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("All edge cases handled."),
		]);

		const runtime = createRuntime({
			models,
			engine: replayEngine,
			store,
			extensions: [ext],
			ownsEngine: true,
			ownsStore: true,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "parallel" },
			});
			const res = await conv.prompt("Test edge cases");
			expect(res.submission.status).toBe("done");
			const results = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(results).toHaveLength(4);
			const texts = results.map((r) =>
				r.model?.[0]?.role === "toolResult"
					? r.model[0].content.map((c) => (c.type === "text" ? c.text : "")).join("")
					: "",
			);
			expect(texts).toContain("first");
			expect(texts).toContain("second");
			expect(texts.some((t) => t.includes("invalid park"))).toBe(true);
			expect(texts.some((t) => t.includes("until or at least one signal"))).toBe(true);
		} finally {
			await runtime.close();
		}
	});

	it("attaches to existing child runs via ToolPark wait with allSettled and any policies", async () => {
		for (const engine of [new InProcessEngine(), new ReplayTestEngine({ replayOnEveryStep: true })]) {
			const store = await openNodeSqliteStore(":memory:");
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const childRunIds: string[] = [];
			let observedOutcomes: unknown;

			const waitChildrenTool = defineTool({
				name: "wait_children",
				description: "Waits on pre-started child runs",
				parameters: Type.Object({ policy: Type.Union([Type.Literal("allSettled"), Type.Literal("any")]) }),
				replay: "safe",
				async execute({ policy }, api) {
					if (!api.wake) {
						return { kind: "wait", runIds: [...childRunIds], policy };
					}
					if (api.wake.kind === "children") observedOutcomes = api.wake.outcomes;
					return { output: [{ type: "text", text: JSON.stringify(api.wake) }] };
				},
			});

			const runtime = createRuntime({
				models,
				engine,
				store,
				extensions: [defineExtension({ name: "children", tools: [waitChildrenTool] })],
				ownsEngine: true,
				ownsStore: true,
			});

			try {
				const childConv1 = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const childConv2 = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const parentConv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});

				scripted.setResponses([
					fauxAssistantMessage("Child 1 finished."),
					fauxAssistantMessage("Child 2 finished."),
					fauxAssistantMessage([fauxToolCall("wait_children", { policy: "allSettled" }, { id: "c-wait-all" })], {
						stopReason: "toolUse",
					}),
					fauxAssistantMessage("All children joined."),
				]);

				const h1 = await childConv1.submit({ type: "input", content: "Run child 1" });
				const h2 = await childConv2.submit({ type: "input", content: "Run child 2" });
				childRunIds.push(expectPresent(h1.runId), expectPresent(h2.runId));

				const res = await parentConv.prompt("Join children");
				expect(res.submission.status).toBe("done");
				expect(observedOutcomes).toHaveLength(2);
				expect((observedOutcomes as Array<{ status: string }>).every((o) => o.status === "completed")).toBe(true);
			} finally {
				await runtime.close();
			}
		}
	});
});
