import { watchTaskTree } from "@tome/agent";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { PostgresDurableEngine } from "@tome/engine-postgres";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import type { DurableEngine, TaskTree, WorkflowDefinition } from "@tome/core/engine";
import { withDatabase } from "../packages/engine-postgres/test/database-fixture.ts";
import { expect, it } from "vitest";

const workflows: readonly WorkflowDefinition[] = [
	{
		name: "project",
		async run(wf) {
			await wf.startChild("loose", {
				runId: "loose",
				workflow: "finish",
				input: "unrelated",
				parentClosePolicy: "abandon",
			});
			await wf.startChild("owned", { runId: "owned", workflow: "draft", input: null });
			return wf.waitForChild("check", "owned").then((outcome) => outcome.status);
		},
	},
	{
		name: "draft",
		async run(wf) {
			await wf.startChild("revision", { runId: "revision", workflow: "finish", input: null });
			await wf.waitForSignal("review", [{ signal: "review", key: "ready" }]);
			return "published";
		},
	},
	{
		name: "finish",
		async run() {
			return "saved";
		},
	},
	{
		name: "missing",
		async run(wf) {
			return wf.step("later", "register_me", null);
		},
	},
];

type Execute = (sql: string) => Promise<void>;
async function onDatabase(backend: string, run: (engine: DurableEngine, exec: Execute) => Promise<void>) {
	const use = async (engine: DurableEngine, exec: Execute) => {
		try {
			engine.register({ workflows, activities: {} });
			await run(engine, exec);
		} finally {
			await engine.close();
		}
	};
	const options = { pollIntervalMs: 15, missingCodePolicy: "wait" as const };
	if (backend === "sqlite") {
		const db = await openNodeSqliteDatabase(":memory:");
		try {
			await use(await SqliteDurableEngine.open(db, { ...options, ownsDb: false }), (sql) => db.exec(sql));
		} finally {
			await db.close();
		}
	} else {
		await withDatabase(async (db) => use(await PostgresDurableEngine.open(db, options), (sql) => db.exec(sql)));
	}
}

for (const backend of ["sqlite", "postgres"]) {
	it(`${backend} follows one tree from before admission through the committed child and parent outcomes`, async () => {
		await onDatabase(backend, async (engine, exec) => {
			const root = "project";
			const watch = await watchTaskTree(engine, root, { pollIntervalMs: 10 });
			expect(watch.value.value.missing).toBe(true);
			watch.start(async () => {});
			try {
				await engine.startRun({ runId: root, workflow: "project", input: null });
				const byId = (id: string) => watch.value.value.nodes.find((node) => node.runId === id);
				await expect.poll(() => byId("revision")?.status, { timeout: 5000 }).toBe("completed");
				await expect.poll(() => byId("owned")?.blocked[0]?.kind).toBe("signal");
				expect(byId(root)?.blocked).toEqual([{ kind: "children", runIds: ["owned"] }]);
				expect(watch.value.value.detachedRunIds).toEqual(["loose"]);
				expect(JSON.stringify(watch.value.value)).not.toContain("unrelated");
				const before = watch.value.cursor;
				await engine.sendSignal({ runId: "owned", signal: "review", key: "ready", payload: null });
				await expect.poll(() => byId(root)?.status, { timeout: 5000 }).toBe("completed");
				expect(watch.value.value.nodes.map((n) => n.runId)).toEqual(["owned", "project", "revision"]);
				expect(watch.value.cursor).not.toEqual(before);
				expect(byId(root)?.blocked).toEqual([]);
				await engine.waitForRun("loose", AbortSignal.timeout(3000));
				await exec("UPDATE tome_engine_runs SET input_json='unreadable' WHERE run_id='loose'");
				if (!engine.taskTreeSource) throw new Error("Missing task tree source");
				const source = engine.taskTreeSource(root);
				const tree = (await source.read(BACKGROUND_CONTEXT)).value;
				expect(tree.detachedRunIds).toEqual(["loose"]);
				expect(tree.nodes).toHaveLength(3);
				await expect(engine.taskTreeSource("loose").read(BACKGROUND_CONTEXT)).rejects.toThrow();
			} finally {
				await watch.stop();
			}
		});
	});
	it(`${backend} distinguishes missing activity code from a queued run waiting for the same key`, async () => {
		await onDatabase(backend, async (engine) => {
			if (!engine.taskGraphSource) throw new Error("Missing active graph");
			const graph = engine.taskGraphSource();
			const nodes = async () => (await graph.read(BACKGROUND_CONTEXT)).value.nodes;
			await engine.startRun({
				runId: "first",
				workflow: "missing",
				input: { text: "private text" },
				concurrencyKey: "shared",
			});
			await expect.poll(async () => (await nodes())[0]?.status, { timeout: 5000 }).toBe("suspended");
			await engine.startRun({ runId: "second", workflow: "finish", input: null, concurrencyKey: "shared" });
			const active = await nodes();
			expect(active.map(({ blocked }) => blocked)).toEqual([
				[{ kind: "definition", workflow: "missing", activities: ["register_me"] }],
				[{ kind: "concurrency", key: "shared" }],
			]);
			expect(JSON.stringify(active)).not.toContain("private text");
			if (!engine.taskTreeSource) throw new Error("Missing task tree");
			for (const record of active) {
				const source = engine.taskTreeSource(record.runId);
				const tree: TaskTree = (await source.read(BACKGROUND_CONTEXT)).value;
				expect(tree.nodes[0]?.blocked).toEqual(record.blocked);
			}
		});
	});
}
