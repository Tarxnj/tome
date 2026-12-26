import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, defineExtension, defineTool, type WorkflowDefinition } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("ToolPark failFast replay", () => {
	for (const nested of [false, true]) {
		it(`preserves the ${nested ? "nested" : "top-level"} wake across repeated recovery without cancelling external runs`, async () => {
			const directory = mkdtempSync(join(tmpdir(), "tome-join-replay-"));
			const path = join(directory, "agent.sqlite");
			const seen = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
			const wakes: unknown[] = [];
			const runIds: string[] = [];
			let initialCalls = 0;
			const target: WorkflowDefinition<{ fail: boolean }, string> = {
				name: "join-target",
				async run(wf, input) {
					await wf.waitForSignal("go", [{ signal: "go", key: "go" }]);
					if (input.fail) throw new Error("first failure");
					return "slow";
				},
			};
			const open = async (stage: number) => {
				const engine = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 10 });
				const store = await openNodeSqliteStore(path);
				const tool = defineTool({
					name: "join",
					description: "Join independently owned jobs",
					parameters: Type.Object({}),
					callers: nested ? ["tools"] : ["model"],
					replay: "safe",
					async execute(_args, api) {
						if (!api.wake) {
							initialCalls++;
							return { kind: "wait", policy: "failFast", runIds: ["slow", "fast"] };
						}
						wakes.push(api.wake);
						runIds.push(api.runId);
						expectPresent(seen[stage]).resolve();
						if (stage < 2) {
							await new Promise<never>((_resolve, reject) => {
								api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true });
							});
						}
						return {};
					},
				});
				const outer = defineTool({
					name: "outer",
					description: "Await nested join",
					parameters: Type.Object({}),
					replay: "safe",
					async execute(_args, api, context) {
						return { isError: (await api.executeTool("join", {}, context, { key: "join" })).isError };
					},
				});
				const scripted = fauxProvider();
				scripted.setResponses(
					stage === 0
						? [
								fauxAssistantMessage([fauxToolCall(nested ? "outer" : "join", {}, { id: "join-call" })], {
									stopReason: "toolUse",
								}),
							]
						: [fauxAssistantMessage("Finished")],
				);
				const models = createModels();
				models.setProvider(scripted.provider);
				const model = scripted.getModel();
				engine.register({ workflows: [target], activities: {} });
				const runtime = createRuntime({
					models,
					engine,
					store,
					extensions: [defineExtension({ name: "join", tools: nested ? [outer, tool] : [tool] })],
					ownsEngine: true,
					ownsStore: true,
					pollIntervalMs: 10,
				});
				return { runtime, engine, model };
			};
			let current = await open(0);
			try {
				for (const runId of ["slow", "fast"]) {
					await current.engine.startRun({ runId, workflow: target.name, input: { fail: runId === "fast" } });
					await expect.poll(async () => (await current.engine.getRunRecord(runId))?.status).toBe("suspended");
				}
				const parked = Promise.withResolvers<void>();
				current.runtime.subscribe((event) => {
					if (event.type === "tool_parked") parked.resolve();
				});
				const conversation = await current.runtime.createConversation({
					agent: { model: { provider: current.model.provider, modelId: current.model.id } },
				});
				const handle = await conversation.submit({ type: "input", content: "Join jobs" });
				await parked.promise;
				await current.engine.sendSignal({ runId: "fast", signal: "go", key: "go", payload: null });
				await expectPresent(seen[0]).promise;
				expect(await current.engine.getRun("slow")).toEqual({ status: "running" });
				expect((await current.engine.getRunRecord("slow"))?.cancelRequested).toBe(false);
				const priorWaits = (await current.engine.getRunHistory(expectPresent(runIds[0]))).filter(
					(entry) => entry.kind === "wait_child" || entry.kind === "wait_any_child",
				);
				expect(priorWaits.length).toBeGreaterThan(0);
				await current.engine.sendSignal({ runId: "slow", signal: "go", key: "go", payload: null });
				await current.runtime.close();
				current = await open(1);
				await expectPresent(seen[1]).promise;
				await expect.poll(() => current.engine.getRun("slow")).toEqual({ status: "completed", value: "slow" });
				await current.runtime.close();
				current = await open(2);
				const recovered = await current.runtime.submission(handle.id);
				if (!recovered) throw new Error("Missing submission");
				expect((await recovered.wait()).status).toBe("done");
				const first = { kind: "children", outcomes: [{ runId: "fast", status: "failed", error: "first failure" }] };
				expect(wakes).toEqual([first, first, first]);
				expect(initialCalls).toBe(1);
				expect((await current.engine.getRunRecord("slow"))?.cancelRequested).toBe(false);
				const history = await current.engine.getRunHistory(expectPresent(runIds[2]));
				for (const prior of priorWaits) expect(history).toContainEqual(prior);
			} finally {
				await current.runtime.close();
				rmSync(directory, { recursive: true, force: true });
			}
		});
	}
});
