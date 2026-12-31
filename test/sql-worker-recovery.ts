import {
	LeaseLostError,
	type ActivityContext,
	type DurableEngine,
	type RunTerminalParticipant,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { expect, it } from "vitest";
import { expectCapability } from "./expect-present.ts";
import { runSessionCases } from "./run-sessions.ts";

type Worker = DurableEngine &
	Required<Pick<DurableEngine, "openRunSession" | "getRunRecord" | "listRunRecords">> & {
		recover(): Promise<number>;
		requeueFailedRun(runId: string): Promise<boolean>;
	};

export type OpenSqlWorker = (options: {
	now?(): number;
	leaseMs?: number;
	maxReclaims?: number;
	worker?: boolean;
	terminalParticipants?: readonly RunTerminalParticipant[];
	concurrency?: number;
	pollIntervalMs: number;
}) => Promise<Worker>;

export function sqlWorkerRecoveryCases(withDatabase: (check: (open: OpenSqlWorker) => Promise<void>) => Promise<void>) {
	runSessionCases(withDatabase);
	it("identifies a version missing on this worker and resumes a saved signal when it arrives", () =>
		withDatabase(async (open) => {
			const id = "draft";
			const gate = { signal: "approve", key: "review" };
			const saved: WorkflowDefinition = {
				name: "draft",
				version: 1,
				run: (wf) => wf.waitForSignal("decision", [gate]),
			};
			const first = await open({ pollIntervalMs: 20 });
			try {
				first.register({ workflows: [saved], activities: {} });
				await first.startRun({ workflow: saved.name, runId: id, input: null });
				await expect.poll(() => first.getRunRecord(id), { timeout: 5000 }).toMatchObject({ status: "suspended" });
			} finally {
				await first.close();
			}
			const worker = await open({ pollIntervalMs: 20 });
			const reader = await open({ worker: false, pollIntervalMs: 20 });
			try {
				worker.register({ workflows: [{ ...saved, version: 2 }], activities: {} });
				expect(await worker.sendSignal({ runId: id, ...gate, payload: true })).toBe("delivered");
				expect(await worker.getRunRecord(id)).toMatchObject({ status: "queued", missingWorkflowVersion: 1 });
				expect(await reader.getRunRecord(id)).not.toHaveProperty("missingWorkflowVersion");
				worker.register({ workflows: [saved], activities: {} });
				expect(await worker.waitForRun(id, AbortSignal.timeout(5000))).toEqual({
					status: "completed",
					value: { kind: "signal", ...gate, value: true },
				});
				expect(await worker.getRunRecord(id)).not.toHaveProperty("missingWorkflowVersion");
			} finally {
				await worker.close();
				await reader.close();
			}
		}));
	it("rejects invalid interruption budgets before they can silently disable recovery limits", () =>
		withDatabase(async (open) => {
			for (const maxReclaims of [NaN, -Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
				const opening = open({ pollIntervalMs: 20, maxReclaims });
				const result = await opening.catch((e: unknown) => e);
				if (!(result instanceof Error)) await (await opening).close();
				expect(result).toBeInstanceOf(RangeError);
				expect(String(result)).toContain("maxReclaims");
			}
			const worker = await open({ pollIntervalMs: 20, maxReclaims: Infinity });
			await worker.close();
		}));
	it("fences the prior worker when peers race to recover a retry after restart", () =>
		withDatabase(checkRetryRecovery));
	it("keeps the first finisher when every candidate settles before the observer restarts", () =>
		withDatabase(checkSelectionRecovery));
	it("releases losing selection waits before the next wait to prevent a false cycle", () =>
		withDatabase(async (open) => {
			const worker = await open({ pollIntervalMs: 10 });
			try {
				await checkSelectionRelease(worker);
			} finally {
				await worker.close();
			}
		}));
}

async function checkRetryRecovery(open: OpenSqlWorker) {
	let now = 100;
	const options = { now: () => now, leaseMs: 60_000, concurrency: 1, pollIntervalMs: 10 };
	const release = Promise.withResolvers<void>();
	const attempts: [number, number][] = [];
	let staleError: unknown;
	let prepared = 0;
	let writes = 0;
	const run = { runId: "send", workflow: "delivery", input: null };
	const workflow: WorkflowDefinition = {
		name: run.workflow,
		async run(wf) {
			await wf.step("prepare", "prepare", null);
			return wf.step("publish", "publish", null, { retry: { maxAttempts: 2, initialDelayMs: 5000 } });
		},
	};
	const activities = {
		prepare: async () => ++prepared,
		async publish(_: null, ctx: ActivityContext) {
			if (!ctx.recovery || !ctx.commit) throw new Error("Expected fenced activity commits");
			const { reclaims } = ctx.recovery;
			attempts.push([ctx.attempt, reclaims]);
			if (ctx.attempt === 1) throw new Error("Retry delivery");
			if (reclaims === 0) await release.promise;
			try {
				return await ctx.commit(async () => ++writes);
			} catch (error) {
				staleError = error;
				throw error;
			}
		},
	};
	const first = await open(options);
	try {
		first.register({ workflows: [workflow], activities });
		await first.startRun(run);
		await expect
			.poll(() => first.getRunRecord(run.runId), { timeout: 5000 })
			.toMatchObject({ status: "suspended", wakeAt: 5100 });
	} finally {
		await first.close();
	}
	const stale = await open(options);
	const workers = [stale];
	try {
		const peer = await open(options);
		workers.push(peer);
		const other = await open(options);
		workers.push(other);
		expect(await stale.startRun(run)).toEqual({ runId: run.runId, created: false });
		now = 5100;
		stale.register({ workflows: [workflow], activities });
		await expect.poll(() => attempts.length, { timeout: 5000 }).toBe(2);
		expect(await peer.recover()).toBe(0);
		now += options.leaseMs;
		expect((await Promise.all([peer.recover(), other.recover()])).sort()).toEqual([0, 1]);
		for (const worker of [peer, other]) worker.register({ workflows: [workflow], activities });
		const expected = { status: "completed", value: 1 };
		expect(await peer.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual(expected);
		release.resolve();
		await expect.poll(() => staleError, { timeout: 5000 }).toBeInstanceOf(LeaseLostError);
		expect(await stale.getRun(run.runId)).toEqual(expected);
		expect(attempts).toEqual([
			[1, 0],
			[2, 0],
			[2, 1],
		]);
		expect(prepared).toBe(1);
		expect(writes).toBe(1);
	} finally {
		release.resolve();
		await Promise.all(workers.map((worker) => worker.close()));
	}
}

async function checkSelectionRecovery(open: OpenSqlWorker) {
	const gate = { signal: "release", key: "go" };
	const finishOrder = ["fast", "slow", "last"];
	const worker: WorkflowDefinition = {
		name: "worker",
		async run(wf) {
			await wf.waitForSignal("start", [gate]);
			return wf.runId;
		},
	};
	const observer: WorkflowDefinition = {
		name: "observer",
		async run(wf) {
			const chooser = expectCapability(wf, "waitForAnyChild");
			return Promise.all([
				chooser.waitForAnyChild("pick", ["slow", "fast"]),
				chooser.waitForAnyChild("other", ["last", "slow"]),
			]);
		},
	};
	const first = await open({ pollIntervalMs: 10 });
	try {
		first.register({ workflows: [worker, observer], activities: {} });
		for (const runId of finishOrder) await first.startRun({ runId, workflow: worker.name, input: null });
		await first.startRun({ runId: "observer", workflow: observer.name, input: null });
		await expect.poll(() => first.getRunRecord("observer"), { timeout: 5000 }).toMatchObject({ status: "suspended" });
	} finally {
		await first.close();
	}
	const next = await open({ pollIntervalMs: 10 });
	try {
		next.register({ workflows: [worker], activities: {} });
		for (const runId of finishOrder) {
			await next.sendSignal({ runId, ...gate, payload: null });
			expect(await next.waitForRun(runId, AbortSignal.timeout(5000))).toEqual({ status: "completed", value: runId });
		}
		next.register({ workflows: [observer], activities: {} });
		expect(await next.waitForRun("observer", AbortSignal.timeout(5000))).toEqual({
			status: "completed",
			value: [
				{ runId: "fast", outcome: { status: "completed", value: "fast" } },
				{ runId: "slow", outcome: { status: "completed", value: "slow" } },
			],
		});
	} finally {
		await next.close();
	}
}

async function checkSelectionRelease(engine: DurableEngine) {
	const records = expectCapability(engine, "getRunRecord");
	const gate = { signal: "resume", key: "go" };
	engine.register({
		workflows: [
			{
				name: "worker",
				async run(wf) {
					await wf.waitForSignal("start", [gate]);
					if (wf.runId === "remaining") return wf.waitForChild("join", "observer");
					return "ready";
				},
			},
			{
				name: "observer",
				async run(wf) {
					const winner = await expectCapability(wf, "waitForAnyChild").waitForAnyChild("pick", [
						"remaining",
						"first",
					]);
					await wf.waitForSignal("finish", [gate]);
					return winner.runId;
				},
			},
		],
		activities: {},
	});
	const resume = (runId: string) => engine.sendSignal({ runId, ...gate, payload: null });
	const state = (runId: string) => expect.poll(() => records.getRunRecord(runId), { timeout: 5000 });
	for (const runId of ["first", "remaining", "observer"]) {
		await engine.startRun({ runId, workflow: runId === "observer" ? "observer" : "worker", input: null });
		await state(runId).toMatchObject({ status: "suspended" });
	}
	await resume("first");
	await state("observer").toMatchObject({ status: "suspended", waitingSignals: [gate] });
	const graph = await expectCapability(engine, "taskGraphSource").taskGraphSource().read(BACKGROUND_CONTEXT);
	expect(graph.value.nodes.find((node) => node.runId === "observer")?.blocked).toEqual([
		{ kind: "signal", subscriptions: [gate] },
	]);
	await resume("remaining");
	await state("remaining").toMatchObject({ status: "suspended" });
	await resume("observer");
	expect(await engine.waitForRun("remaining", AbortSignal.timeout(5000))).toEqual({
		status: "completed",
		value: { status: "completed", value: "first" },
	});
}

export async function checkCancelledLease(worker: Worker, expire: (sql: string) => Promise<void>) {
	const job = { workflow: "job", runId: "interrupted", input: null };
	worker.register({ workflows: [{ name: job.workflow, run: async () => "unexpected" }], activities: {} });
	await worker.startRun(job);
	await expire(`UPDATE tome_engine_runs SET status='running', lease_owner='old', lease_epoch=1, lease_expires_at=1,
 cancel_requested=1,cancel_reason='operator stopped' WHERE run_id='interrupted'`);
	expect(await worker.recover()).toBe(1);
	expect(await worker.getRun(job.runId)).toEqual({ status: "cancelled", reason: "operator stopped" });
	expect(await worker.recover()).toBe(0);
}
