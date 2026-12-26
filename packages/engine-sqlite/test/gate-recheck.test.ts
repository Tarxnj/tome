import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRegistry, createRuntime, defineExtension, defineTool } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("gate rechecks", () => {
	for (const nested of [false, true]) {
		for (const mode of ["publication", "reopen", "during-hook", "abort"] as const) {
			it(`rechecks ${nested ? "nested" : "top-level"} earlier gates on ${mode} without executing the unsafe tool`, async () => {
				const directory = mkdtempSync(join(tmpdir(), "tome-gate-recheck-"));
				const path = join(directory, "agent.sqlite");
				let checks = 0;
				let executions = 0;
				const entered = Promise.withResolvers<void>();
				const release = Promise.withResolvers<void>();
				const command = defineTool({
					name: "command",
					...(nested ? { callers: ["tools"] as const } : {}),
					description: "Unsafe command",
					parameters: Type.Object({}),
					async execute() {
						executions++;
						return {};
					},
				});
				const before = defineExtension({
					name: "quiet",
					hooks: {
						async beforeTool(call) {
							if (call.name !== "command") return;
							checks++;
							if (mode === "during-hook") {
								entered.resolve();
								await release.promise;
							}
						},
					},
				});
				const block = defineExtension({
					name: "quiet",
					hooks: {
						beforeTool(call) {
							if (call.name !== "command") return;
							checks++;
							return { kind: "block", reason: "Now blocked" };
						},
					},
				});
				const approval = defineExtension({
					name: "approval",
					hooks: {
						beforeTool(call) {
							if (call.name !== "command") return;
							return { kind: "sleep", sleep: { signals: [{ signal: "approval", key: "yes" }] } };
						},
					},
				});
				const outer = defineTool({
					name: "outer",
					description: "Nested coordinator",
					parameters: Type.Object({}),
					replay: "safe",
					async execute(_args, api, context) {
						const child = await api.executeTool("command", {}, context);
						return {
							...(child.output !== undefined && { output: child.output }),
							isError: child.isError,
							...(child.diagnostics !== undefined && { diagnostics: child.diagnostics }),
						};
					},
				});
				const registry = createRegistry([
					defineExtension({ name: "tools", tools: nested ? [command, outer] : [command] }),
					before,
					approval,
				]);
				const open = async (first: boolean) => {
					const engine = await openNodeSqliteEngine(path, { pollIntervalMs: 10 });
					const store = await openNodeSqliteStore(path);
					const scripted = fauxProvider();
					scripted.setResponses(
						first
							? [
									fauxAssistantMessage(fauxToolCall(nested ? "outer" : "command", {}, { id: "command" }), {
										stopReason: "toolUse",
									}),
									fauxAssistantMessage("Finished"),
								]
							: [fauxAssistantMessage("Finished")],
					);
					const models = createModels();
					models.setProvider(scripted.provider);
					const model = scripted.getModel();
					const runtime = createRuntime({
						models,
						engine,
						store,
						registry,
						ownsEngine: true,
						ownsStore: true,
						pollIntervalMs: 10,
					});
					return { runtime, engine, model, store };
				};
				let host = await open(true);
				try {
					const c = await host.runtime.createConversation({
						agent: { model: { provider: host.model.provider, modelId: host.model.id } },
					});
					const submission = await c.submit({ type: "input", content: "Do work" });
					if (mode === "during-hook") {
						await entered.promise;
						registry.install(block);
						release.resolve();
					} else {
						await expect
							.poll(async () => {
								if (!nested) return (await host.engine.getRunRecord(expectPresent(submission.runId)))?.status;
								const gates = await host.store.getState<{ runId: string }[]>(c.id, "tome.pending-gates");
								const child = gates?.find((gate) => gate.runId !== submission.runId);
								return child ? (await host.engine.getRunRecord(child.runId))?.status : undefined;
							})
							.toBe("suspended");
						if (mode === "reopen") {
							await host.runtime.close();
							registry.install(block);
							host = await open(false);
						} else if (mode === "abort") await c.abort("Cancelled gate");
						else registry.install(block);
					}
					await expect
						.poll(async () => (await host.runtime.submission(submission.id))?.status(), { timeout: 1500 })
						.toMatchObject({ status: mode === "abort" ? "unanswered" : "done" });
					expect(checks).toBe(mode === "abort" ? 1 : 2);
					expect(executions).toBe(0);
					if (nested) expect((await host.store.getState(c.id, "tome.pending-gates")) ?? []).toEqual([]);
				} finally {
					release.resolve();
					await host.runtime.close();
					rmSync(directory, { recursive: true, force: true });
				}
			});
		}
	}
});

describe("gate recheck boundaries", () => {
	it("does not re-gate a parked execution or wake unrelated signal waits", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 });
		const store = await openNodeSqliteStore(":memory:");
		let oldChecks = 0;
		let newChecks = 0;
		let executions = 0;
		const tool = defineTool({
			name: "park",
			description: "Execution wait",
			replay: "safe",
			parameters: Type.Object({}),
			async execute(_args, api) {
				executions++;
				return api.wake ? {} : { kind: "sleep", signals: [{ signal: "finish", key: "yes" }] };
			},
		});
		const registry = createRegistry([
			defineExtension({
				name: "tools",
				tools: [tool],
				hooks: {
					beforeTool() {
						oldChecks++;
					},
				},
			}),
		]);
		const scripted = fauxProvider();
		scripted.setResponses([
			fauxAssistantMessage(fauxToolCall("park", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage("Done"),
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		engine.register({
			workflows: [
				{
					name: "unrelated",
					async run(wf) {
						return wf.waitForSignal("wait", [{ signal: "go", key: "yes" }]);
					},
				},
			],
			activities: {},
		});
		const runtime = createRuntime({ models, engine, store, registry, ownsEngine: true, ownsStore: true });
		try {
			const c = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const s = await c.submit({ type: "input", content: "Wait" });
			await expect.poll(async () => (await engine.getRunRecord(expectPresent(s.runId)))?.status).toBe("suspended");
			await engine.startRun({ runId: "other", workflow: "unrelated", input: null });
			await expect.poll(async () => (await engine.getRunRecord("other"))?.status).toBe("suspended");
			registry.install(
				defineExtension({
					name: "block",
					hooks: {
						beforeTool() {
							newChecks++;
							return { kind: "block", reason: "Block" };
						},
					},
				}),
			);
			await engine.sendSignal({ runId: expectPresent(s.runId), signal: "finish", key: "yes", payload: null });
			expect((await s.wait()).status).toBe("done");
			expect(oldChecks).toBe(1);
			expect(newChecks).toBe(0);
			expect(executions).toBe(2);
			expect((await engine.getRunRecord("other"))?.status).toBe("suspended");
		} finally {
			await runtime.close();
		}
	});
	it("keeps an already-started unsafe effect outside reopening gate checks", async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-gate-unsafe-"));
		const path = join(directory, "agent.sqlite");
		let effects = 0;
		let gates = 0;
		const reached = Promise.withResolvers<void>();
		const tool = defineTool({
			name: "unsafe",
			description: "External effect",
			parameters: Type.Object({}),
			async execute(_args, api) {
				effects++;
				reached.resolve();
				await new Promise<never>((_resolve, reject) =>
					api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true }),
				);
				return {};
			},
		});
		const registry = createRegistry([
			defineExtension({
				name: "tools",
				tools: [tool],
				hooks: {
					beforeTool() {
						gates++;
					},
				},
			}),
		]);
		const open = async (first: boolean) => {
			const engine = await openNodeSqliteEngine(path, { pollIntervalMs: 10 });
			const scripted = fauxProvider();
			scripted.setResponses(
				first
					? [fauxAssistantMessage(fauxToolCall("unsafe", {}), { stopReason: "toolUse" })]
					: [fauxAssistantMessage("Interrupted")],
			);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			const runtime = createRuntime({
				models,
				engine,
				store: await openNodeSqliteStore(path),
				registry,
				ownsEngine: true,
				ownsStore: true,
			});
			return { runtime, model };
		};
		let host = await open(true);
		try {
			const c = await host.runtime.createConversation({
				agent: { model: { provider: host.model.provider, modelId: host.model.id } },
			});
			const s = await c.submit({ type: "input", content: "Effect" });
			await reached.promise;
			await host.runtime.close();
			registry.install(
				defineExtension({
					name: "block",
					hooks: {
						beforeTool() {
							gates++;
							return { kind: "block", reason: "New policy" };
						},
					},
				}),
			);
			host = await open(false);
			expect((await expectPresent(await host.runtime.submission(s.id)).wait()).status).toBe("done");
			expect(effects).toBe(1);
			expect(gates).toBe(1);
		} finally {
			await host.runtime.close();
			rmSync(directory, { recursive: true, force: true });
		}
	});
});

it("rechecks both gates after a second sleeping gate expires and keeps the first approval", async () => {
	let clock = 0;
	const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10, now: () => clock });
	const store = await openNodeSqliteStore(":memory:");
	let firstChecks = 0;
	let secondChecks = 0;
	let executions = 0;
	const tool = defineTool({
		name: "gated",
		description: "Two gates",
		parameters: Type.Object({}),
		async execute() {
			executions++;
			return {};
		},
	});
	const first = defineExtension({
		name: "first",
		hooks: {
			async beforeTool(_call, api) {
				firstChecks++;
				if (api.wake?.kind === "signal" && api.wake.signal === "first") await api.putState("approved", true);
				if (await api.getState("approved")) return;
				return { kind: "sleep", sleep: { signals: [{ signal: "first", key: "approve" }] } };
			},
		},
	});
	const second = defineExtension({
		name: "second",
		hooks: {
			beforeTool(_call, api) {
				secondChecks++;
				return api.wake?.kind === "timeout"
					? { kind: "block", reason: "Second gate expired" }
					: { kind: "sleep", sleep: { until: 1000 } };
			},
		},
	});
	const registry = createRegistry([defineExtension({ name: "tools", tools: [tool] }), first, second]);
	const scripted = fauxProvider();
	scripted.setResponses([
		fauxAssistantMessage(fauxToolCall("gated", {}), { stopReason: "toolUse" }),
		fauxAssistantMessage("Blocked"),
	]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const runtime = createRuntime({
		models,
		engine,
		store,
		registry,
		now: () => clock,
		ownsEngine: true,
		ownsStore: true,
	});
	try {
		const c = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
		const s = await c.submit({ type: "input", content: "Go" });
		await expect.poll(async () => (await engine.getRunRecord(expectPresent(s.runId)))?.status).toBe("suspended");
		await engine.sendSignal({ runId: expectPresent(s.runId), signal: "first", key: "approve", payload: null });
		await expect.poll(async () => (await engine.getRunRecord(expectPresent(s.runId)))?.wakeAt).toBe(1000);
		clock = 1000;
		registry.install(defineExtension({ name: "publication" }));
		expect((await s.wait()).status).toBe("done");
		expect(firstChecks).toBe(3);
		expect(secondChecks).toBe(2);
		expect(executions).toBe(0);
	} finally {
		await runtime.close();
	}
});

it("keeps signal-driven gates for an adapter without the buffered-signal capability", async () => {
	const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 });
	const store = await openNodeSqliteStore(":memory:");
	const port: import("@tome/core/engine").DurableEngine = {
		register: (defs) => engine.register(defs),
		startRun: (options) => engine.startRun(options),
		sendSignal: (options) => engine.sendSignal(options),
		getRun: (runId) => engine.getRun(runId),
		waitForRun: (runId, signal) => engine.waitForRun(runId, signal),
		cancelRun: (runId, reason) => engine.cancelRun(runId, reason),
		close: () => engine.close(),
	};
	const tool = defineTool({
		name: "command",
		description: "No automatic recheck",
		parameters: Type.Object({}),
		async execute() {
			return {};
		},
	});
	const registry = createRegistry([
		defineExtension({
			name: "tools",
			tools: [tool],
			hooks: {
				beforeTool() {
					return { kind: "sleep", sleep: { signals: [{ signal: "approval", key: "yes" }] } };
				},
			},
		}),
	]);
	const scripted = fauxProvider();
	scripted.setResponses([
		fauxAssistantMessage(fauxToolCall("command", {}), { stopReason: "toolUse" }),
		fauxAssistantMessage("Blocked"),
	]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const runtime = createRuntime({ models, engine: port, store, registry, ownsEngine: true, ownsStore: true });
	try {
		const c = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
		const s = await c.submit({ type: "input", content: "Gate" });
		await expect.poll(async () => (await engine.getRunRecord(expectPresent(s.runId)))?.status).toBe("suspended");
		expect(await c.getState("tome.pending-gates")).toBeUndefined();
		registry.install(
			defineExtension({
				name: "tools",
				tools: [tool],
				hooks: {
					beforeTool() {
						return { kind: "block", reason: "Now blocked" };
					},
				},
			}),
		);
		await runtime.sendSignal(expectPresent(s.runId), "approval", "yes", null);
		expect((await s.wait()).status).toBe("done");
	} finally {
		await runtime.close();
	}
});
