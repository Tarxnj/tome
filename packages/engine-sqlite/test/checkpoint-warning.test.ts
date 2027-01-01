import { checkpointWarning, defineCheckpointTask } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it, vi } from "vitest";
import { readCheckpointWarning, SqliteDurableEngine } from "../src/index.ts";

it.each(["repeat", "advance", "child", "external", "intentional-repeat", "large"] as const)(
	"inspects saved phase work without changing the journal after restart (%s)",
	async (mode) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const reached = Promise.withResolvers<void>();
		const calls: number[] = [];
		const task = defineCheckpointTask<null, { phase: "review"; index: number; data: string }, number>({
			name: "draft",
			version: 2,
			initial: () => ({ phase: "review", index: 0, data: mode === "large" ? "x".repeat(65536) : "private" }),
			phases: {
				async review({ checkpoint, stepIndex, signal, activity }) {
					calls.push(stepIndex);
					if (stepIndex === 4) {
						if (calls.length === 5) {
							reached.resolve();
							await new Promise<void>((resolve) =>
								signal.addEventListener("abort", () => resolve(), { once: true }),
							);
						}
						return { status: "completed", result: checkpoint.index };
					}
					if (mode === "child" && stepIndex === 2) {
						if (!activity.startChild) throw new Error("Missing child launcher");
						const child = await activity.startChild("check", { runId: "child", workflow: "check", input: null });
						await child.result();
					}
					if (mode === "advance")
						return { status: "running", checkpoint: { ...checkpoint, index: stepIndex + 1 } };
					if (mode === "external" || mode === "intentional-repeat")
						return { status: "running", checkpoint, progress: mode };
					return { status: "running", checkpoint };
				},
			},
		});
		const open = async () => {
			const engine = await SqliteDurableEngine.open(db, { prefix: "drafts_", now: () => 1000 });
			engine.register({
				workflows: [task.workflow, { name: "check", run: async () => null }],
				activities: task.activities,
			});
			return engine;
		};
		try {
			const first = await open();
			try {
				await first.startRun({ runId: "draft", workflow: task.name, input: null });
				await reached.promise;
				const saved = await first.getRunHistory("draft");
				const expected = { firstStep: 0, lastStep: 3 };
				if (mode === "child") expect(saved.some((row) => row.kind === "activity_child")).toBe(true);
				expect(checkpointWarning(saved)).toEqual(mode === "repeat" || mode === "large" ? expected : undefined);
				expect(await readCheckpointWarning(db, "draft", "drafts_")).toEqual(
					mode === "repeat" ? expected : undefined,
				);
				expect(await first.getRunHistory("draft")).toStrictEqual(saved);
			} finally {
				await first.close();
			}
			const second = await open();
			try {
				expect(await second.waitForRun("draft", AbortSignal.timeout(5000))).toEqual({
					status: "completed",
					value: mode === "advance" ? 4 : 0,
				});
				expect(calls).toEqual([0, 1, 2, 3, 4, 4]);
				expect(await readCheckpointWarning(db, "draft", "drafts_")).toBeUndefined();
				expect(checkpointWarning(await second.getRunHistory("draft"))).toBeUndefined();
			} finally {
				await second.close();
			}
		} finally {
			await db.close();
		}
	},
);

it("ignores damaged phase results without hiding a driver failure", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const engine = await SqliteDurableEngine.open(db);
		await engine.close();
		expect(await readCheckpointWarning(db, "missing")).toBeUndefined();
		const row = {
			kind: "step",
			status: "ok",
			value_json: "{",
			run_id: "draft",
			step_key: "step:phase:0:x",
			created_at: 1,
		};
		const query = vi.spyOn(db, "all");
		try {
			for (const valueJson of ["{", "1e999"]) {
				query.mockResolvedValueOnce(Array.from({ length: 4 }, () => ({ ...row, value_json: valueJson })));
				expect(await readCheckpointWarning(db, "draft")).toBeUndefined();
			}
			const failure = new Error("Cannot read row");
			query.mockResolvedValueOnce(
				Array.from({ length: 4 }, () => ({
					...row,
					get value_json() {
						throw failure;
					},
				})),
			);
			await expect(readCheckpointWarning(db, "draft")).rejects.toBe(failure);
		} finally {
			query.mockRestore();
		}
	} finally {
		await db.close();
	}
});

it("stops an unchanged strict phase once and reopens the decision without calling the handler again", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const calls: number[] = [];
	const task = defineCheckpointTask<null, { phase: "advance"; detail: { step: number; title: string } }, number>({
		name: "progress",
		onNoProgress: "fail",
		stepOptions: { retry: { maxAttempts: 3 } },
		initial: () => ({ phase: "advance", detail: { step: 0, title: "private" } }),
		phases: {
			async advance({ checkpoint, stepIndex }) {
				calls.push(stepIndex);
				if (stepIndex === 0) {
					checkpoint.detail.step++;
					return { status: "running", checkpoint };
				}
				if (stepIndex === 1) return { status: "running", checkpoint, progress: "external" };
				if (stepIndex === 2) return { status: "running", checkpoint, progress: "intentional-repeat" };
				if (stepIndex === 3) return { status: "sleeping", checkpoint, until: 0 };
				if (stepIndex === 4)
					return { status: "running", checkpoint: { detail: { title: "private", step: 1 }, phase: "advance" } };
				return { status: "completed", result: stepIndex };
			},
		},
	});
	try {
		for (const first of [true, false]) {
			const engine = await SqliteDurableEngine.open(db);
			try {
				engine.register({ workflows: [task.workflow], activities: task.activities });
				if (first) await engine.startRun({ runId: "work", workflow: task.name, input: null });
				const result = await engine.waitForRun("work", AbortSignal.timeout(5000));
				expect(result).toMatchObject({
					status: "failed",
					error: { code: "CHECKPOINT_STALLED", message: expect.stringContaining("step 4") },
				});
				expect(JSON.stringify(result)).not.toContain("private");
				expect(calls).toEqual([0, 1, 2, 3, 4]);
				expect(checkpointWarning(await engine.getRunHistory("work"))).toBeUndefined();
			} finally {
				await engine.close();
			}
		}
	} finally {
		await db.close();
	}
});
