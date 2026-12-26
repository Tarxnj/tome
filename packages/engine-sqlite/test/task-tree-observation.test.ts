import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { createModels } from "@tome/ai";
import { createRuntime, InProcessEngine, ReplayTestEngine, readActiveCompactions, watchTaskTree } from "@tome/agent";
import { agentLoop, contextCompaction } from "@tome/agent/workflows";
import type { DurableEngine, WorkflowDefinition } from "@tome/core/engine";
import { openNodeJsonlDatabase } from "@tome/spine/sqlite/jsonl/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

test("observes queued sessions together and hides private task inputs in the graph view", async () => {
	const engine = await openNodeSqliteEngine(":memory:", { worker: false, hostTimers: false });
	const runtime = createRuntime({ models: createModels(), engine, ownsEngine: true });
	try {
		for (const id of [21, 22])
			await engine.startRun({
				runId: `task-${id}`,
				workflow: agentLoop.name,
				input: { conversationId: id, prompt: "private-input" },
			});
		const snapshot = await engine.taskGraphSource().read(BACKGROUND_CONTEXT);
		expect(JSON.stringify(snapshot.value)).not.toContain("private-input");
		expect(snapshot.value.nodes[0]).not.toHaveProperty("input");
		const view = await runtime.taskGraph();
		expect(view.rootRunIds).toEqual(["task-21", "task-22"]);
		expect(view.conversations.map((c) => c.conversationId)).toEqual([21, 22]);
		expect(JSON.stringify(view)).not.toContain("private-input");
	} finally {
		await runtime.close();
	}
});

test("associates built-in runs with valid conversation IDs only", async () => {
	const engine = await openNodeSqliteEngine(":memory:", { worker: false, hostTimers: false });
	try {
		engine.register({ workflows: [agentLoop], activities: {} });
		for (const [i, input] of [
			null,
			[],
			{},
			{ conversationId: -1 },
			{ conversationId: "7" },
			{ conversationId: 7 },
		].entries()) {
			const runId = `queued-${i}`;
			await engine.startRun({ runId, workflow: agentLoop.name, input });
			const snapshot = await engine.taskGraphSource().read(BACKGROUND_CONTEXT);
			expect(snapshot.value.nodes.find((node) => node.runId === runId)?.conversationId).toBe(
				i === 5 ? 7 : undefined,
			);
			const tree = await watchTaskTree(engine, runId);
			try {
				expect(tree.value.value.conversations).toEqual(i === 5 ? [{ runId, conversationId: 7 }] : []);
			} finally {
				await tree.stop();
			}
		}
	} finally {
		await engine.close();
	}
});

test("restores the active summary and its retry before queued requests without exposing private inputs", async () => {
	const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 5, hostTimers: false });
	const workflow = contextCompaction.name;
	const retryAt = Date.UTC(2100, 0, 1);
	const work: WorkflowDefinition = {
		name: workflow,
		async run(wf) {
			await wf.sleepUntil("summary-retry", retryAt);
			return null;
		},
	};
	try {
		engine.register({ workflows: [work, { ...work, name: "unrelated" }], activities: {} });
		const input = { conversationId: 3, reason: "threshold", blocking: false, instructions: "private prompt" };
		await engine.startRun({ workflow, runId: "z-current", input, concurrencyKey: "convo-3" });
		await engine.drive();
		expect((await engine.getRunRecord("z-current"))?.status).toBe("suspended");
		await engine.startRun({
			workflow,
			runId: "a-next",
			input: { ...input, reason: "manual", blocking: true },
			concurrencyKey: "convo-3",
		});
		await engine.startRun({
			workflow,
			runId: "overflow",
			input: { ...input, conversationId: 4, reason: "overflow", blocking: true },
		});
		await engine.startRun({ workflow: "unrelated", runId: "unrelated", input });
		for (const [index, malformed] of [
			null,
			[],
			{},
			{ ...input, conversationId: -1 },
			{ ...input, reason: "unknown" },
			{ ...input, blocking: 1 },
		].entries()) {
			await engine.startRun({ workflow, runId: `malformed-${index}`, input: malformed, concurrencyKey: "convo-3" });
		}
		await engine.drive();
		expect((await engine.getRunRecord("overflow"))?.status).toBe("suspended");
		expect((await engine.getRunRecord("a-next"))?.status).toBe("queued");
		const restored = await readActiveCompactions(engine);
		expect(restored.filter((task) => task.conversationId === 3)).toEqual([
			{ runId: "z-current", mode: "background", conversationId: 3, retryAt },
			{ runId: "a-next", mode: "manual", conversationId: 3 },
		]);
		expect(restored).toHaveLength(3);
		expect(restored).toContainEqual({ runId: "overflow", mode: "blocking", conversationId: 4, retryAt });
		// The graph and each task tree are separate committed reads. A task may already have disappeared.
		const readTree = engine.taskTreeSource.bind(engine);
		engine.taskTreeSource = (id) => readTree(id === "overflow" ? "gone" : id);
		expect((await readActiveCompactions(engine)).map((task) => task.runId)).toEqual(["z-current", "a-next"]);
		Object.defineProperty(engine, "taskTreeSource", { value: undefined });
		await expect(readActiveCompactions(engine)).rejects.toThrow("does not support committed task-tree observation");
	} finally {
		await engine.close();
	}
});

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
		const all = await runtime.watchTaskGraph({ pollIntervalMs: 5 });
		all.start(async () => {});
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
			await expect.poll(() => all.value.value.rootRunIds).toEqual([root, detached]);
			expect(all.value.value.nodes.map((n) => n.runId)).toEqual([root, child, grandchild, detached]);
			expect(all.value.value.conversations).toEqual([]);
			await expect
				.poll(() =>
					all.value.value.nodes.find((n) => n.runId === grandchild)?.blocked.some((b) => b.kind === "signal"),
				)
				.toBe(true);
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
			await expect.poll(() => all.value.value.nodes.map((n) => n.runId)).toEqual([detached]);
			await runtime.sendSignal(detached, "go", "go", null);
			await engine.waitForRun(detached);
			await expect.poll(() => all.value.value.nodes.length).toBe(0);
			await runtime.close();
			expect(await all.closed).toEqual({ kind: "stopped" });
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
