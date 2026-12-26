import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { it } from "vitest";
import { checkCheckpointFailure } from "./checkpoint-failure.ts";

it("retains checkpoint failure details in memory", async () => checkCheckpointFailure(new InProcessEngine()));
it("retains checkpoint failure details during replay", async () => checkCheckpointFailure(new ReplayTestEngine()));
it("retains checkpoint failure details in SQLite", async () =>
	checkCheckpointFailure(await openNodeSqliteEngine(":memory:")));
