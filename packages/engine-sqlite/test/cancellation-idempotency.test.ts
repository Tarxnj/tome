import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

const engines = [
	{ name: "in-process", open: async () => new InProcessEngine() },
	{ name: "replay-test", open: async () => new ReplayTestEngine() },
	{ name: "SQLite", open: () => openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 }) },
];

for (const factory of engines)
	describe(`${factory.name} cancellation identity`, () => {
		for (const ending of factory.name === "SQLite" ? ["repeat"] : ["repeat", "close"])
			it(`retains the first accepted reason through ${ending} while cleanup drains`, async () => {
				const entered = Promise.withResolvers<void>();
				const cleaning = Promise.withResolvers<void>();
				const finish = Promise.withResolvers<void>();
				const engine = await factory.open();
				engine.register({
					workflows: [
						{
							name: "job",
							async run(wf) {
								try {
									await wf.step("entered", "entered", null);
									await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
									return null;
								} catch (error) {
									if (wf.signal.aborted) await wf.nonCancellable(() => wf.step("cleanup", "cleanup", null));
									throw error;
								}
							},
						},
					],
					activities: {
						entered: async () => {
							entered.resolve();
							return null;
						},
						cleanup: async () => {
							cleaning.resolve();
							await finish.promise;
							return null;
						},
					},
				});
				try {
					await engine.startRun({ runId: "job", workflow: "job", input: null });
					await entered.promise;
					const first = engine.cancelRun("job", "first request");
					await cleaning.promise;
					const duplicate = ending === "close" ? engine.close() : engine.cancelRun("job", "later request");
					finish.resolve();
					expect(await engine.waitForRun("job")).toEqual({ status: "cancelled", reason: "first request" });
					expect(await Promise.all([first, duplicate])).toEqual([
						"cancelled",
						ending === "close" ? undefined : "cancelled",
					]);
				} finally {
					finish.resolve();
					await engine.close();
				}
			});
	});
