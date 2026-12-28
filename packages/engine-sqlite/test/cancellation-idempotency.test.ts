import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";
import { cancellationProbe } from "./fixtures/cancellation-probe.ts";

const engines = [
	{ name: "in-process", open: async () => new InProcessEngine() },
	{ name: "replay-test", open: async () => new ReplayTestEngine() },
	{ name: "SQLite", open: () => openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 }) },
];

for (const factory of engines)
	describe(`${factory.name} cancellation identity`, () => {
		for (const ending of factory.name === "SQLite" ? ["repeat"] : ["repeat", "close"])
			it(`retains the first accepted reason through ${ending} while cleanup drains`, async () => {
				const probe = cancellationProbe("job");
				const engine = await factory.open();
				engine.register({
					workflows: [probe.workflow],
					activities: probe.activities,
				});
				try {
					await engine.startRun({ runId: "job", workflow: "job", input: null });
					await probe.entered;
					const first = engine.cancelRun("job", "first request");
					await probe.cleaning;
					const duplicate = ending === "close" ? engine.close() : engine.cancelRun("job", "later request");
					probe.finish();
					expect(await engine.waitForRun("job")).toEqual({ status: "cancelled", reason: "first request" });
					expect(await Promise.all([first, duplicate])).toEqual([
						"cancelled",
						ending === "close" ? undefined : "cancelled",
					]);
				} finally {
					probe.finish();
					await engine.close();
				}
			});
	});
