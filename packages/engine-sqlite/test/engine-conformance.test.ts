import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerEngineConformance } from "@tome/agent/conformance";
import { describe, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

registerEngineConformance({ describe, it }, "SqliteDurableEngine (:memory:)", async (use) => {
	const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
	try {
		await use(engine);
	} finally {
		await engine.close();
	}
});

registerEngineConformance({ describe, it }, "SqliteDurableEngine (file WAL)", async (use) => {
	const dir = mkdtempSync(join(tmpdir(), "tome-engine-conf-"));
	const file = join(dir, "engine.sqlite");
	const engine = await openNodeSqliteEngine(file, { pollIntervalMs: 15 });
	try {
		await use(engine);
	} finally {
		await engine.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
