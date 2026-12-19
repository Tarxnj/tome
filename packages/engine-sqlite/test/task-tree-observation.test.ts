import { createModels } from "@tome/ai";
import { createRuntime, InProcessEngine, ReplayTestEngine, watchTaskTree } from "@tome/agent";
import type { DurableEngine, WorkflowDefinition } from "@tome/core/engine";
import { openNodeJsonlDatabase } from "@tome/core/sqlite/jsonl/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

const root = "wf:observation:root";
const child = `${root}:child`;
const grandchild = `${child}:child`;
const detached = `${root}:detached`;
const workflows: readonly WorkflowDefinition[] = [
	{
		name: "observation.root",
		supervision: "drain",
		async run(wf, input) {
			if (input && typeof input === "object") Object.assign(input, { conversationId: 1000 });
			await wf.startChild("child", { runId: child, workflow: "observation.child", input: null });
			await wf.startChild("detached", {
				runId: detached,
				workflow: "observation.hold",
				input: null,
				parentClosePolicy: "abandon",
			});
			return "root body";
		},
	},
	{
		name: "observation.child",
		async run(wf) {
			await wf.startChild("child", { runId: grandchild, workflow: "observation.hold", input: null });
			await wf.waitForSignal("hold", [{ signal: "go", key: "go" }]);
			return "child body";
		},
	},
	{
		name: "observation.hold",
		async run(wf) {
			await wf.waitForSignal("hold", [{ signal: "go", key: "go" }]);
			return "released";
		},
	},
];

for (const backend of ["memory", "replay", "sqlite", "jsonl"] as const) {
	test(`${backend} observes the whole owned tree and real waits, resumes and keeps detached work outside`, async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-tree-observation-"));
		const engine: DurableEngine =
			backend === "memory"
				? new InProcessEngine()
				: backend === "replay"
					? new ReplayTestEngine()
					: backend === "sqlite"
						? await openNodeSqliteEngine(join(dir, "state.sqlite"), { pollIntervalMs: 10 })
						: await SqliteDurableEngine.open(await openNodeJsonlDatabase(join(dir, "state.jsonl")), {
								ownsDb: true,
								pollIntervalMs: 10,
							});
		const runtime = createRuntime({ models: createModels(), engine, ownsEngine: true, workflows });
		const watch = await runtime.watchTaskTree(root, { pollIntervalMs: 5 });
		watch.start(async () => {});
		try {
			expect(watch.value.value.missing).toBe(true);
			const work = await runtime.startWorkflow("observation.root", { conversationId: 999 }, { runId: root });
			await expect.poll(() => watch.value.value.nodes.length).toBe(3);
			expect(watch.value.value.nodes.find((node) => node.runId === root)?.input).toEqual({ conversationId: 999 });
			await expect
				.poll(() =>
					watch.value.value.nodes
						.find((node) => node.runId === grandchild)
						?.blocked.some((reason) => reason.kind === "signal"),
				)
				.toBe(true);
			expect(watch.value.value.detachedRunIds).toEqual([detached]);
			expect(watch.value.value.conversations).toEqual([]);
			const after = watch.value.cursor;
			await watch.stop();
			await runtime.sendSignal(child, "go", "go", null);
			await runtime.sendSignal(grandchild, "go", "go", null);
			expect(await work.result()).toEqual({ status: "completed", value: "root body" });
			const resumed = await runtime.watchTaskTree(root, { after, pollIntervalMs: 5 });
			expect(resumed.value.continuity).toBe("continuous");
			expect(resumed.value.value.nodes.every((node) => node.status === "completed")).toBe(true);
			expect(await engine.getRun(detached)).toEqual({ status: "running" });
			await runtime.sendSignal(detached, "go", "go", null);
			await engine.waitForRun(detached);
			await runtime.close();
			expect(await resumed.closed).toEqual({ kind: "stopped" });
		} finally {
			await watch.stop();
			await runtime.close();
			await rm(dir, { recursive: true, force: true });
		}
	});
}

test("a read-only engine observes commits and purged roots without reconciling or mutating the writer", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-tree-reader-"));
	const path = join(dir, "state.sqlite");
	const writer = await openNodeSqliteEngine(path, { pollIntervalMs: 10 });
	writer.register({
		workflows: [
			{
				name: "hold",
				async run(wf) {
					await wf.waitForSignal("hold", [{ signal: "go", key: "go" }]);
					return "done";
				},
			},
		],
		activities: {},
	});
	await writer.startRun({ runId: root, workflow: "hold", input: null });
	const errors: unknown[] = [];
	const reader = await openNodeSqliteEngine(path, {
		mode: "read-only",
		worker: true,
		reclaimOwnLeasesOnOpen: true,
		terminalParticipants: [
			{
				beforeStart() {
					throw new Error("reader reconciled");
				},
				beforeTerminal() {
					throw new Error("reader settled");
				},
			},
		],
		onError: (error) => errors.push(error),
	});
	const watch = await watchTaskTree(reader, root, { pollIntervalMs: 5 });
	watch.start(async () => {});
	try {
		await expect(reader.cancelRun(root)).rejects.toThrow("read-only");
		await expect(reader.recover()).rejects.toThrow("read-only");
		await expect(reader.purgeSettledRuns()).rejects.toThrow("read-only");
		await writer.sendSignal({ runId: root, signal: "go", key: "go", payload: null });
		await writer.waitForRun(root);
		await expect.poll(() => watch.value.value.nodes[0]?.status).toBe("completed");
		await writer.purgeSettledRuns();
		await expect.poll(() => watch.value.value.missing).toBe(true);
	} finally {
		await watch.stop();
		await reader.close();
		await writer.close();
		await rm(dir, { recursive: true, force: true });
	}
	expect(errors).toEqual([]);
});
