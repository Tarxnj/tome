import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	conversationId,
	createRuntime,
	defineExtension,
	defineTool,
	defineWorkflow,
	RuntimeClosedError,
	SUBMISSION_SETTLED_SIGNAL,
	entryId,
	type EntryId,
	type SubmissionSettledSignal,
} from "@tome/agent";
import type { AgentActivityMap } from "@tome/agent/workflows";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import type { WorkflowDefinition } from "@tome/core/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("durable agent capabilities", () => {
	it("exposes entry() and entries() on HookApi and ToolExecutionApi including cancel()", async () => {
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		const model = faux.getModel();

		const observed: {
			beforeRequestCount?: number;
			toolEntriesCount?: number;
			toolFirstKind?: string | undefined;
			cancelEntriesCount?: number;
			afterRunRange?: readonly EntryId[];
			afterRunFirstKind?: string | undefined;
			afterRunAnswerKind?: string | undefined;
		} = {};

		const inspectTool = defineTool({
			name: "inspect_entries",
			description: "Read conversation entries",
			parameters: Type.Object({ park: Type.Optional(Type.Boolean()) }),
			replay: "safe",
			async execute(args, api) {
				const page = await api.entries({ order: "ascending" }, 2);
				observed.toolEntriesCount = page.items.length;
				const first = page.items[0];
				if (first) {
					const single = await api.entry(first.id);
					observed.toolFirstKind = single?.kind;
				}
				if (args.park) {
					return { kind: "sleep", signals: [{ signal: "resume", key: "k" }] };
				}
				return { output: [{ type: "text", text: `seen:${page.items.length}` }] };
			},
			async cancel(_args, api) {
				const page = await api.entries({ order: "ascending" }, 50);
				observed.cancelEntriesCount = page.items.length;
			},
		});

		const ext = defineExtension({
			name: "entry-inspector",
			tools: [inspectTool],
			hooks: {
				beforeRequest: async (_req, api) => {
					const page = await api.entries({ order: "ascending" }, 50);
					observed.beforeRequestCount = page.items.length;
				},
				afterRun: async (summary, api) => {
					expect(summary.firstEntryId).toBeDefined();
					expect(summary.answerEntryId).toBeDefined();
					if (summary.firstEntryId === undefined || summary.answerEntryId === undefined)
						throw new Error("Missing run entries");
					const range = await api.entries(
						{ minEntryId: summary.firstEntryId, maxEntryId: summary.answerEntryId, order: "ascending" },
						50,
					);
					observed.afterRunRange = range.items.map((e) => e.id);
					observed.afterRunFirstKind = (await api.entry(summary.firstEntryId))?.kind;
					observed.afterRunAnswerKind = (await api.entry(summary.answerEntryId))?.kind;
				},
			},
		});

		const store = await openNodeSqliteStore(":memory:");
		const engine = await openNodeSqliteEngine(":memory:", { concurrency: 2, pollIntervalMs: 5 });
		const runtime = createRuntime({
			models,
			store,
			engine,
			extensions: [ext],
			ownsStore: true,
			ownsEngine: true,
			pollIntervalMs: 5,
		});
		try {
			faux.setResponses([
				fauxAssistantMessage(fauxToolCall("inspect_entries", {}), { stopReason: "toolUse" }),
				fauxAssistantMessage("done"),
			]);
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const result = await conv.prompt("Inspect history");
			await conv.waitForIdle();
			expect(result.submission.status).toBe("done");
			expect(observed.beforeRequestCount).toBeGreaterThanOrEqual(1);
			expect(observed.toolEntriesCount).toBe(2);
			expect(observed.toolFirstKind).toBeDefined();
			expect(observed.afterRunRange?.length).toBeGreaterThanOrEqual(3);
			expect(observed.afterRunFirstKind).toBe("tome.user");
			expect(observed.afterRunAnswerKind).toBe("tome.assistant");

			faux.setResponses([
				fauxAssistantMessage(fauxToolCall("inspect_entries", { park: true }), { stopReason: "toolUse" }),
			]);
			const parked = await conv.submit({ type: "input", content: "Park and abort" });
			await expect
				.poll(async () => {
					const runs = (await engine.listRuns()).items;
					return runs.some((r) => r.status === "suspended");
				})
				.toBe(true);
			await conv.abort("cancel test");
			expect((await parked.wait()).status).toBe("unanswered");
			expect(observed.cancelEntriesCount).toBeGreaterThanOrEqual(4);
		} finally {
			await runtime.close();
		}
	});

	it("supports durable api.runWorkflow with version routing, summary.firstEntryId, restart survival, and abort cancellation in afterRun", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-after-run-wf-"));
		const dbPath = join(dir, "session.sqlite");

		const postV1: WorkflowDefinition<{ first: number; answer: number }, { version: number; count: number }> = {
			name: "post.extract",
			version: 1,
			async run() {
				return { version: 1, count: 0 };
			},
		};
		const postV2: WorkflowDefinition<{ first: number; answer: number }, { version: number; count: number }> = {
			name: "post.extract",
			version: 2,
			async run(wf, input) {
				const wake = await wf.waitForSignal<{ bonus: number }>("gate", [{ signal: "extract.done", key: "k1" }]);
				const bonus = wake.kind === "signal" ? wake.value.bonus : 0;
				return { version: 2, count: input.answer - input.first + bonus };
			},
		};

		const openHost = async () => {
			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			const model = faux.getModel();
			const store = await openNodeSqliteStore(dbPath);
			const engine = await openNodeSqliteEngine(dbPath, { concurrency: 2, pollIntervalMs: 5 });
			const ext = defineExtension({
				name: "post-extractor",
				hooks: {
					afterRun: async (summary, api) => {
						if (!api.runWorkflow) throw new Error("Missing afterRun runWorkflow");
						if (summary.firstEntryId === undefined || summary.answerEntryId === undefined) {
							throw new Error("Missing firstEntryId or answerEntryId");
						}
						const outcome = await api.runWorkflow<
							{ first: number; answer: number },
							{ version: number; count: number }
						>("extract", {
							workflow: "post.extract",
							version: 2,
							input: { first: summary.firstEntryId, answer: summary.answerEntryId },
						});
						if (outcome.status === "completed") {
							await api.putState("extracted", outcome.value);
						}
					},
				},
			});
			const runtime = createRuntime({
				models,
				store,
				engine,
				workflows: [postV1, postV2],
				extensions: [ext],
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 5,
			});
			return { runtime, faux, model, engine, store };
		};

		let host = await openHost();
		try {
			host.faux.setResponses([fauxAssistantMessage("final answer")]);
			const conv = await host.runtime.createConversation({
				agent: { model: { provider: host.model.provider, modelId: host.model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Summarize" });
			const settled = await handle.wait();
			expect(settled.status).toBe("done");

			let childId = "";
			await expect
				.poll(async () => {
					const runs = (await host.engine.listRuns({ workflow: "post.extract" })).items;
					const waiting = runs.find((r) => r.status === "suspended");
					childId = waiting?.runId ?? "";
					return childId;
				})
				.not.toBe("");

			expect((await conv.snapshot()).activeRun).toBeDefined();
			let idleResolved = false;
			const idlePromise = conv.waitForIdle().then(() => {
				idleResolved = true;
			});
			await expect.poll(async () => (await conv.snapshot()).activeRun !== undefined).toBe(true);
			expect(idleResolved).toBe(false);

			await host.runtime.close();
			await idlePromise.catch(() => {});

			host = await openHost();
			const reopened = expectPresent(await host.runtime.openConversation(conv.id));
			expect((await reopened.snapshot()).activeRun).toBeDefined();

			await host.runtime.workflow(childId).signal("extract.done", "k1", { bonus: 10 });
			await reopened.waitForIdle();

			const runs = (await host.engine.listRuns({ workflow: "post.extract" })).items;
			expect(runs).toHaveLength(1);
			expect(runs[0]?.version).toBe(2);
			const extracted = await reopened.getState<{ version: number; count: number }>("extracted");
			expect(extracted?.version).toBe(2);
			expect(extracted?.count).toBeGreaterThanOrEqual(11);

			host.faux.setResponses([fauxAssistantMessage("abort during afterRun")]);
			const second = await reopened.submit({ type: "input", content: "Second turn" });
			expect((await second.wait()).status).toBe("done");
			let secondChildId = "";
			await expect
				.poll(async () => {
					const all = (await host.engine.listRuns({ workflow: "post.extract" })).items;
					const waiting = all.find((r) => r.status === "suspended" && r.runId !== childId);
					secondChildId = waiting?.runId ?? "";
					return secondChildId;
				})
				.not.toBe("");
			await reopened.abort("cancel afterRun");
			await reopened.waitForIdle();
			expect((await host.runtime.workflow(secondChildId).result()).status).toBe("cancelled");
		} finally {
			await host.runtime.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("supports ToolExecutionApi.runWorkflow across replay, park rounds, duplicate keys, abort cascade, unsafe recovery, and early return", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-tool-wf-"));
		const dbPath = join(dir, "session.sqlite");

		const jobV1: WorkflowDefinition<{ label: string }, { label: string; ver: number; approved: boolean }> = {
			name: "tool.job",
			version: 1,
			async run(_wf, input) {
				return { label: input.label, ver: 1, approved: false };
			},
		};
		const jobV2: WorkflowDefinition<{ label: string }, { label: string; ver: number; approved: boolean }> = {
			name: "tool.job",
			version: 2,
			async run(wf, input) {
				if (input.label.startsWith("instant:")) {
					return { label: input.label, ver: 2, approved: true };
				}
				const wake = await wf.waitForSignal<{ approved: boolean }>("approve", [
					{ signal: "job.approve", key: input.label },
				]);
				return { label: input.label, ver: 2, approved: wake.kind === "signal" && wake.value.approved };
			},
		};

		const openHost = async (mode: "safe" | "unsafe" | "leak" | "parked-rounds" | "duplicate-key") => {
			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			const model = faux.getModel();
			const store = await openNodeSqliteStore(dbPath);
			const engine = await openNodeSqliteEngine(dbPath, { concurrency: 2, pollIntervalMs: 5 });
			const runJobTool = defineTool({
				name: "run_job",
				description: "Run an owned durable workflow from a tool",
				parameters: Type.Object({ label: Type.String() }),
				replay: mode === "unsafe" ? "unsafe" : "safe",
				async execute({ label }, api) {
					if (!api.runWorkflow) throw new Error("Missing tool runWorkflow");
					if (mode === "leak") {
						void api.runWorkflow("leaked", { workflow: "tool.job", version: 2, input: { label } });
						await expect
							.poll(async () => {
								const all = (await engine.listRuns({ workflow: "tool.job" })).items;
								return all.some((r) => r.status === "suspended");
							})
							.toBe(true);
						return { output: [{ type: "text", text: "returned-early" }] };
					}
					if (mode === "parked-rounds") {
						if (!api.wake) {
							const first = await api.runWorkflow<
								{ label: string },
								{ label: string; ver: number; approved: boolean }
							>("phase", {
								workflow: "tool.job",
								version: 2,
								input: { label: `instant:${label}:round0` },
							});
							if (first.status !== "completed") throw new Error("Round 0 failed");
							return {
								kind: "sleep",
								signals: [{ signal: "round.next", key: label }],
								checkpoint: { round0: first.value.label },
							};
						}
						const second = await api.runWorkflow<
							{ label: string },
							{ label: string; ver: number; approved: boolean }
						>("phase", {
							workflow: "tool.job",
							version: 2,
							input: { label: `instant:${label}:round1` },
						});
						if (second.status !== "completed") throw new Error("Round 1 failed");
						const prev = (api.checkpoint as { round0: string }).round0;
						return { output: [{ type: "text", text: `${prev}|${second.value.label}` }] };
					}
					if (mode === "duplicate-key") {
						const first = api.runWorkflow("dup", {
							workflow: "tool.job",
							version: 2,
							input: { label: `instant:${label}:a` },
						});
						await expect(
							api.runWorkflow("dup", {
								workflow: "tool.job",
								version: 2,
								input: { label: `instant:${label}:b` },
							}),
						).rejects.toThrow("already used");
						const same = api.runWorkflow("dup", {
							workflow: "tool.job",
							version: 2,
							input: { label: `instant:${label}:a` },
						});
						const [r1, r2] = await Promise.all([first, same]);
						expect(r1).toEqual(r2);
						return { output: [{ type: "text", text: "dup-checked" }] };
					}
					const outcome = await api.runWorkflow<
						{ label: string },
						{ label: string; ver: number; approved: boolean }
					>("job", {
						workflow: "tool.job",
						version: 2,
						input: { label },
					});
					if (outcome.status !== "completed") {
						return { isError: true, output: [{ type: "text", text: `status:${outcome.status}` }] };
					}
					return {
						output: [
							{ type: "text", text: `${outcome.value.label}:v${outcome.value.ver}:${outcome.value.approved}` },
						],
					};
				},
			});
			const runtime = createRuntime({
				models,
				store,
				engine,
				workflows: [jobV1, jobV2],
				extensions: [defineExtension({ name: "tool-wf-ext", tools: [runJobTool] })],
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 5,
			});
			return { runtime, faux, model, engine, store };
		};

		const waitSuspendedJob = async (
			engine: Awaited<ReturnType<typeof openNodeSqliteEngine>>,
			excludeIds = new Set<string>(),
		) => {
			let id = "";
			await expect
				.poll(async () => {
					const runs = (await engine.listRuns({ workflow: "tool.job" })).items;
					const waiting = runs.find((r) => r.status === "suspended" && !excludeIds.has(r.runId));
					id = waiting?.runId ?? "";
					return id;
				})
				.not.toBe("");
			return id;
		};

		let host = await openHost("safe");
		try {
			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("run_job", { label: "alpha" }), { stopReason: "toolUse" }),
			]);
			const conv = await host.runtime.createConversation({
				agent: { model: { provider: host.model.provider, modelId: host.model.id } },
			});
			const sub = await conv.submit({ type: "input", content: "Run alpha" });
			const alphaChildId = await waitSuspendedJob(host.engine);

			await host.runtime.close();
			host = await openHost("safe");
			host.faux.setResponses([fauxAssistantMessage("alpha complete")]);
			await host.runtime.workflow(alphaChildId).signal("job.approve", "alpha", { approved: true });

			const alphaSettled = await expectPresent(await host.runtime.submission(sub.id)).wait();
			expect(alphaSettled.status).toBe("done");
			const reopenedConv = expectPresent(await host.runtime.openConversation(conv.id));
			const ctxAfterAlpha = await reopenedConv.context();
			const toolText = ctxAfterAlpha.messages
				.filter((m) => m.role === "toolResult")
				.flatMap((m) => m.content)
				.filter((c) => c.type === "text")
				.map((c) => c.text)
				.join("");
			expect(toolText).toContain("alpha:v2:true");
			expect((await host.engine.listRuns({ workflow: "tool.job" })).items).toHaveLength(1);

			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("run_job", { label: "beta" }), { stopReason: "toolUse" }),
			]);
			const betaSub = await reopenedConv.submit({ type: "input", content: "Run beta" });
			const betaChildId = await waitSuspendedJob(host.engine, new Set([alphaChildId]));
			await reopenedConv.abort("operator cancel");
			expect((await betaSub.wait()).status).toBe("unanswered");
			expect((await host.runtime.workflow(betaChildId).result()).status).toBe("cancelled");

			await host.runtime.close();
			host = await openHost("unsafe");
			const unsafeConv = expectPresent(await host.runtime.openConversation(conv.id));
			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("run_job", { label: "gamma" }), { stopReason: "toolUse" }),
			]);
			const gammaSub = await unsafeConv.submit({ type: "input", content: "Run gamma" });
			const gammaChildId = await waitSuspendedJob(host.engine, new Set([alphaChildId, betaChildId]));

			await host.runtime.close();
			host = await openHost("unsafe");
			host.faux.setResponses([fauxAssistantMessage("gamma recovered")]);
			const gammaSettled = await expectPresent(await host.runtime.submission(gammaSub.id)).wait();
			expect(gammaSettled.status).toBe("done");
			expect((await host.runtime.workflow(gammaChildId).result()).status).toBe("cancelled");

			await host.runtime.close();
			host = await openHost("leak");
			const leakConv = expectPresent(await host.runtime.openConversation(conv.id));
			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("run_job", { label: "delta" }), { stopReason: "toolUse" }),
				fauxAssistantMessage("delta done"),
			]);
			const deltaRes = await leakConv.prompt("Run delta");
			expect(deltaRes.submission.status).toBe("done");
			const allJobs = (await host.engine.listRuns({ workflow: "tool.job" })).items;
			const deltaJob = allJobs.find(
				(r) => r.runId !== alphaChildId && r.runId !== betaChildId && r.runId !== gammaChildId,
			);
			expect(deltaJob).toBeDefined();
			expect((await host.runtime.workflow(expectPresent(deltaJob).runId).result()).status).toBe("cancelled");

			await host.runtime.close();
			host = await openHost("parked-rounds");
			const parkConv = expectPresent(await host.runtime.openConversation(conv.id));
			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("run_job", { label: "epsilon" }), { stopReason: "toolUse" }),
				fauxAssistantMessage("epsilon done"),
			]);
			const parkSub = await parkConv.submit({ type: "input", content: "Run epsilon" });
			let parkedAgentRunId = "";
			await expect
				.poll(async () => {
					const runs = (await host.engine.listRuns({ workflow: "tome.agentLoop" })).items;
					const suspended = runs.find((r) => r.status === "suspended");
					parkedAgentRunId = suspended?.runId ?? "";
					return parkedAgentRunId;
				})
				.not.toBe("");
			await host.runtime.sendSignal(parkedAgentRunId, "round.next", "epsilon", {});
			expect((await parkSub.wait()).status).toBe("done");
			const parkMessages = (await parkConv.context()).messages
				.filter((m) => m.role === "toolResult")
				.flatMap((m) => m.content)
				.filter((c) => c.type === "text")
				.map((c) => c.text)
				.join("\n");
			expect(parkMessages).toContain("instant:epsilon:round0|instant:epsilon:round1");

			await host.runtime.close();
			host = await openHost("duplicate-key");
			const dupConv = expectPresent(await host.runtime.openConversation(conv.id));
			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("run_job", { label: "zeta" }), { stopReason: "toolUse" }),
				fauxAssistantMessage("zeta done"),
			]);
			const dupRes = await dupConv.prompt("Run zeta");
			expect(dupRes.submission.status).toBe("done");
		} finally {
			await host.runtime.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("delivers durable SubmissionDraft.notify signals across restart, immediate/stale writes, and aborts", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-notify-"));
		const dbPath = join(dir, "session.sqlite");

		const gateTool = defineTool({
			name: "hold",
			description: "Wait for release signal",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api) {
				if (api.wake?.kind === "signal") {
					return { output: [{ type: "text", text: "released" }] };
				}
				return { kind: "sleep", signals: [{ signal: "hold.release", key: "k" }] };
			},
		});

		const openHost = async () => {
			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			const model = faux.getModel();
			const store = await openNodeSqliteStore(dbPath);
			const engine = await openNodeSqliteEngine(dbPath, { concurrency: 4, pollIntervalMs: 5 });

			let runtimeRef: ReturnType<typeof createRuntime> | undefined;

			const activities = {
				"orch.submitInput": async (input: {
					conversationId: number;
					runId: string;
					key: string;
					prompt: string;
				}) => {
					const conv = expectPresent(
						await expectPresent(runtimeRef).openConversation(conversationId(input.conversationId)),
					);
					const handle = await conv.submit({
						type: "input",
						content: input.prompt,
						requestId: `req:${input.key}`,
						notify: { runId: input.runId, key: input.key },
					});
					return { submissionId: handle.id };
				},
			};

			const orchestrator = defineWorkflow<
				{ conversationId: number; key: string; prompt: string },
				{ status: string; answerEntryId?: number },
				typeof activities
			>({
				name: "orch.delegate",
				async run(wf, input) {
					await wf.step("submit", "orch.submitInput", {
						conversationId: input.conversationId,
						runId: wf.runId,
						key: input.key,
						prompt: input.prompt,
					});
					const wake = await wf.waitForSignal<SubmissionSettledSignal>("settled", [
						{ signal: SUBMISSION_SETTLED_SIGNAL, key: input.key },
					]);
					if (wake.kind !== "signal") return { status: "timeout" };
					const sub = wake.value;
					return {
						status: sub.status,
						...(sub.settlement.status === "done" && sub.settlement.answerEntryId !== undefined
							? { answerEntryId: sub.settlement.answerEntryId }
							: {}),
					};
				},
			});

			const collector = defineWorkflow<{ signal: string; key: string }, SubmissionSettledSignal>({
				name: "orch.waiter",
				async run(wf, input) {
					const wake = await wf.waitForSignal<SubmissionSettledSignal>("wait", [
						{ signal: input.signal, key: input.key },
					]);
					if (wake.kind !== "signal") throw new Error("Expected signal");
					return wake.value;
				},
			});

			const runtime = createRuntime({
				models,
				store,
				engine,
				workflows: [orchestrator, collector],
				activities,
				extensions: [defineExtension({ name: "hold-ext", tools: [gateTool] })],
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 5,
			});
			runtimeRef = runtime;
			return { runtime, faux, model, engine, store, orchestrator, collector };
		};

		let host = await openHost();
		try {
			const conv = await host.runtime.createConversation({
				agent: { model: { provider: host.model.provider, modelId: host.model.id } },
			});
			await expect(conv.submit({ type: "input", content: "bad", notify: { runId: " ", key: "k" } })).rejects.toThrow(
				"notify.runId",
			);
			await expect(conv.submit({ type: "input", content: "bad", notify: { runId: "r", key: "" } })).rejects.toThrow(
				"notify.key",
			);
			await expect(
				conv.submit({ type: "input", content: "bad", notify: { runId: "r", key: "k", signal: "  " } }),
			).rejects.toThrow("notify.signal");

			host.faux.setResponses([fauxAssistantMessage(fauxToolCall("hold", {}), { stopReason: "toolUse" })]);
			const orchHandle = await host.runtime.startWorkflow(host.orchestrator, {
				conversationId: conv.id,
				key: "turn-1",
				prompt: "Do work",
			});

			let agentRunId = "";
			await expect
				.poll(async () => {
					const runs = (await host.engine.listRuns({ workflow: "tome.agentLoop" })).items;
					const suspended = runs.find((r) => r.status === "suspended");
					agentRunId = suspended?.runId ?? "";
					return agentRunId;
				})
				.not.toBe("");

			await host.runtime.close();
			host = await openHost();
			host.faux.setResponses([fauxAssistantMessage("orchestrated answer")]);
			await host.runtime.sendSignal(agentRunId, "hold.release", "k", {});

			const orchOutcome = await host.runtime
				.workflow<{ status: string; answerEntryId?: number }>(orchHandle.runId)
				.result();
			expect(orchOutcome.status).toBe("completed");
			if (orchOutcome.status === "completed") {
				expect(orchOutcome.value.status).toBe("done");
				expect(orchOutcome.value.answerEntryId).toBeDefined();
			}

			const conv2 = expectPresent(await host.runtime.openConversation(conv.id));

			const writeWaiter = await host.runtime.startWorkflow(host.collector, {
				signal: "custom.settled",
				key: "write-ok",
			});
			await conv2.submit({
				type: "write",
				entry: { kind: "app.note", data: { text: "hello" } },
				notify: { runId: writeWaiter.runId, key: "write-ok", signal: "custom.settled" },
			});
			const writeOutcome = await writeWaiter.result();
			expect(writeOutcome.status).toBe("completed");
			if (writeOutcome.status === "completed") {
				expect(writeOutcome.value.settlement.status).toBe("done");
			}

			const staleWaiter = await host.runtime.startWorkflow(host.collector, {
				signal: SUBMISSION_SETTLED_SIGNAL,
				key: "write-stale",
			});
			await conv2.submit({
				type: "write",
				entry: { kind: "app.note", data: { text: "stale" } },
				expectedHead: entryId(999_999),
				notify: { runId: staleWaiter.runId, key: "write-stale" },
			});
			const staleOutcome = await staleWaiter.result();
			expect(staleOutcome.status).toBe("completed");
			if (staleOutcome.status === "completed") {
				expect(staleOutcome.value.settlement).toEqual({ status: "unanswered", reason: "stale" });
			}

			host.faux.setResponses([fauxAssistantMessage(fauxToolCall("hold", {}), { stopReason: "toolUse" })]);
			const abortRunWaiter = await host.runtime.startWorkflow(host.collector, {
				signal: SUBMISSION_SETTLED_SIGNAL,
				key: "run-aborted",
			});
			const activeSub = await conv2.submit({
				type: "input",
				content: "Will abort",
				notify: { runId: abortRunWaiter.runId, key: "run-aborted" },
			});

			const queuedAbortWaiter = await host.runtime.startWorkflow(host.collector, {
				signal: SUBMISSION_SETTLED_SIGNAL,
				key: "queued-aborted",
			});
			const queuedSub = await conv2.submit({
				type: "input",
				content: "Queued then aborted",
				whenBusy: "followUp",
				notify: { runId: queuedAbortWaiter.runId, key: "queued-aborted" },
			});
			expect(await queuedSub.abort()).toBe("aborted");
			const queuedAbortOutcome = await queuedAbortWaiter.result();
			expect(queuedAbortOutcome.status).toBe("completed");
			if (queuedAbortOutcome.status === "completed") {
				expect(queuedAbortOutcome.value.settlement).toEqual({ status: "unanswered", reason: "aborted" });
			}

			await expect
				.poll(async () => {
					const active = await host.store.getActiveRun(conv2.id);
					if (!active) return false;
					const run = await host.engine.getRun(active.runId);
					return run?.status === "running";
				})
				.toBe(true);
			await conv2.abort("abort active");
			expect((await activeSub.wait()).status).toBe("unanswered");
			const abortRunOutcome = await abortRunWaiter.result();
			expect(abortRunOutcome.status).toBe("completed");
			if (abortRunOutcome.status === "completed") {
				expect(abortRunOutcome.value.settlement).toEqual({ status: "unanswered", reason: "aborted" });
			}

			await host.runtime.close();
			await expect(queuedSub.abort()).rejects.toBeInstanceOf(RuntimeClosedError);
		} finally {
			await host.runtime.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("delivers SubmissionDraft.notify on InProcessEngine (non-buffered signal engine) and on continue draining queued writes", async () => {
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		const model = faux.getModel();

		const waiter = defineWorkflow<{ key: string }, SubmissionSettledSignal, AgentActivityMap>({
			name: "inproc.waiter",
			async run(wf, input) {
				const buffered = await wf.step("check", "signal.checkBuffered", {
					runId: wf.runId,
					subscriptions: [{ signal: SUBMISSION_SETTLED_SIGNAL, key: input.key }],
				});
				if (buffered) return buffered.value as SubmissionSettledSignal;
				const wake = await wf.waitForSignal<SubmissionSettledSignal>("wait", [
					{ signal: SUBMISSION_SETTLED_SIGNAL, key: input.key },
				]);
				if (wake.kind !== "signal") throw new Error("Expected signal");
				return wake.value;
			},
		});

		const runtime = createRuntime({ models, workflows: [waiter] });
		try {
			faux.setResponses([fauxAssistantMessage("ok")]);
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const wfHandle = await runtime.startWorkflow(waiter, { key: "inproc-1" });
			await conv.submit({
				type: "input",
				content: "Hello in-process",
				notify: { runId: wfHandle.runId, key: "inproc-1" },
			});
			const outcome = await wfHandle.result();
			expect(outcome.status).toBe("completed");
			if (outcome.status === "completed") {
				expect(outcome.value.settlement.status).toBe("done");
			}

			const conv2 = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const runAdmission = await runtime.store.admitSubmission(
				conv2.id,
				{ type: "input", content: "Seed active" },
				{ now: 1, runIdFactory: () => "seed-run" },
			);
			expect(runAdmission.action).toBe("start_run");
			const writeWaiter = await runtime.startWorkflow(waiter, { key: "continue-write" });
			await conv2.submit({
				type: "write",
				entry: { kind: "app.deferred", data: { ok: true } },
				notify: { runId: writeWaiter.runId, key: "continue-write" },
			});
			await runtime.store.clearActiveRun(conv2.id, "seed-run");
			faux.setResponses([fauxAssistantMessage("continued")]);
			const cont = await conv2.submit({ type: "continue" });
			expect((await cont.wait()).status).toBe("done");
			const writeOutcome = await writeWaiter.result();
			expect(writeOutcome.status).toBe("completed");
			if (writeOutcome.status === "completed") {
				expect(writeOutcome.value.settlement.status).toBe("done");
			}
		} finally {
			await runtime.close();
		}
	});
});
