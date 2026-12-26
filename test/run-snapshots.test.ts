import { checkInvalidOutput, outcomes } from "./workflow-results.ts";
import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { it } from "vitest";
import { checkRegistration, checkRunSnapshot, starts } from "./run-snapshots.ts";

it.each(starts)("snapshots %s requests in memory", async (start) => checkRunSnapshot(new InProcessEngine(), start));
it.each(starts)("snapshots %s requests during replay", async (start) =>
	checkRunSnapshot(new ReplayTestEngine(), start),
);
it.each(starts)("snapshots %s requests on SQLite", async (start) =>
	checkRunSnapshot(await openNodeSqliteEngine(":memory:"), start),
);

it("keeps the previous in-process registration after an invalid update", () =>
	checkRegistration(new InProcessEngine()));
it("keeps the previous replay registration after an invalid update", () => checkRegistration(new ReplayTestEngine()));
it("keeps the previous SQLite registration after an invalid update", async () =>
	checkRegistration(await openNodeSqliteEngine(":memory:")));

it.each(outcomes)("handles invalid %s output in memory", (test) =>
	checkInvalidOutput(test, () => new InProcessEngine()),
);
it.each(outcomes)("handles invalid %s output on replay", (test) =>
	checkInvalidOutput(test, () => new ReplayTestEngine()),
);
it.each(outcomes)("handles invalid %s output on SQLite", (test) =>
	checkInvalidOutput(test, () => openNodeSqliteEngine(":memory:")),
);
