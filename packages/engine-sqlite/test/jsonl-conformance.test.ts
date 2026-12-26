import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerEngineConformance } from "@tome/agent/conformance";
import { openNodeJsonlDatabase } from "@tome/spine/sqlite/jsonl/node";
import { describe, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

registerEngineConformance({ describe, it }, "SqliteDurableEngine (authoritative JSONL)", async (use) => {
	const dir = mkdtempSync(join(tmpdir(), "tome-engine-jsonl-"));
	const db = await openNodeJsonlDatabase(join(dir, "state.jsonl"));
	const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 15 });
	try {
		await use(engine);
	} finally {
		await engine.close();
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
