import { expectCapability } from "./expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { WorkflowDefinition } from "@tome/core/engine";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

it("matches wf.version() upgrade behavior across SQLite and PostgreSQL for in-flight vs new runs", async () => {
	const pglite = new PGlite();
	const pgDb = fromPglite(pglite);
	const dir = mkdtempSync(join(tmpdir(), "tome-version-"));
	const dbPath = join(dir, "engine.sqlite");
	const activities = {
		"step.a": async () => "A",
		"step.b": async () => "B",
		"step.b2": async () => "B2",
	};
	const v1Workflow: WorkflowDefinition<null, string> = {
		name: "versioned-job",
		async run(wf) {
			const a = await wf.step("a", "step.a", null);
			const b = await wf.step("b", "step.b", null);
			await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
			return `${a}-${b}`;
		},
	};
	const v2Workflow: WorkflowDefinition<null, string> = {
		name: "versioned-job",
		async run(wf) {
			const a = await wf.step("a", "step.a", null);
			const ver = await expectCapability(wf, "version").version("replace-b", 1, 2);
			const b = ver === 1 ? await wf.step("b", "step.b", null) : await wf.step("b2", "step.b2", null);
			await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
			return `${a}-${b}`;
		},
	};

	try {
		const sq1 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
		sq1.register({ workflows: [v1Workflow], activities });
		await sq1.startRun({ runId: "sq-legacy", workflow: "versioned-job", input: null });
		await expect.poll(async () => (await sq1.getRunRecord("sq-legacy"))?.status).toBe("suspended");
		await sq1.close();

		const sq2 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
		try {
			sq2.register({ workflows: [v2Workflow], activities });
			await sq2.startRun({ runId: "sq-new", workflow: "versioned-job", input: null });
			await expect.poll(async () => (await sq2.getRunRecord("sq-new"))?.status).toBe("suspended");
			await sq2.sendSignal({ runId: "sq-legacy", signal: "go", key: "k", payload: null });
			await sq2.sendSignal({ runId: "sq-new", signal: "go", key: "k", payload: null });
			expect(await sq2.waitForRun("sq-legacy")).toEqual({ status: "completed", value: "A-B" });
			expect(await sq2.waitForRun("sq-new")).toEqual({ status: "completed", value: "A-B2" });
		} finally {
			await sq2.close();
		}

		const pg1 = await PostgresDurableEngine.open(pgDb, { pollIntervalMs: 15, notifyChannel: false });
		pg1.register({ workflows: [v1Workflow], activities });
		await pg1.startRun({ runId: "pg-legacy", workflow: "versioned-job", input: null });
		await expect.poll(async () => (await pg1.getRunRecord("pg-legacy"))?.status).toBe("suspended");
		await pg1.close();

		const pg2 = await PostgresDurableEngine.open(pgDb, { pollIntervalMs: 15, notifyChannel: false });
		try {
			pg2.register({ workflows: [v2Workflow], activities });
			await pg2.startRun({ runId: "pg-new", workflow: "versioned-job", input: null });
			await expect.poll(async () => (await pg2.getRunRecord("pg-new"))?.status).toBe("suspended");
			await pg2.sendSignal({ runId: "pg-legacy", signal: "go", key: "k", payload: null });
			await pg2.sendSignal({ runId: "pg-new", signal: "go", key: "k", payload: null });
			expect(await pg2.waitForRun("pg-legacy")).toEqual({ status: "completed", value: "A-B" });
			expect(await pg2.waitForRun("pg-new")).toEqual({ status: "completed", value: "A-B2" });
		} finally {
			await pg2.close();
		}
	} finally {
		await pglite.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
