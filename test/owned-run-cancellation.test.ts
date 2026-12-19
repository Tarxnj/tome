import { PGlite } from "@electric-sql/pglite";
import { InProcessEngine, ReplayTestEngine, waitForAnyChild } from "@tome/agent/engine";
import { WaitCycleError } from "@tome/core/engine";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

it.each([
	["in-process", "cancel"],
	["replay", "cancel"],
	["in-process", "close"],
	["replay", "close"],
])("aborts children before parents on %s %s", async (backend, operation) => {
	const abortOrder: string[] = [];
	const inProc = backend === "in-process" ? new InProcessEngine() : new ReplayTestEngine({ replayOnEveryStep: false });
	try {
		const childReady = Promise.withResolvers<void>();
		inProc.register({
			workflows: [
				{
					name: "sc.child",
					async run(wf) {
						wf.signal.addEventListener("abort", () => abortOrder.push("child"), { once: true });
						childReady.resolve();
						await wf.waitForSignal("never", [{ signal: "never", key: "k" }]);
						return null;
					},
				},
				{
					name: "sc.parent",
					supervision: "drain",
					async run(wf) {
						wf.signal.addEventListener("abort", () => abortOrder.push("parent"), { once: true });
						const child = await wf.startChild("c", { runId: "sc-child", workflow: "sc.child", input: null });
						await child.result();
						return null;
					},
				},
			],
			activities: {},
		});
		await inProc.startRun({ runId: "sc-parent", workflow: "sc.parent", input: null });
		await childReady.promise;
		if (operation === "close") await inProc.close();
		else await inProc.cancelRun("sc-parent", "stop");
		expect(abortOrder).toEqual(["child", "parent"]);
	} finally {
		await inProc.close();
	}
});
it.each(["in-process", "replay"])(
	"rejects self waits and drains a reused completed child once on %s",
	async (backend) => {
		const inProc =
			backend === "in-process" ? new InProcessEngine() : new ReplayTestEngine({ replayOnEveryStep: false });
		try {
			let executions = 0;
			inProc.register({
				workflows: [
					{
						name: "sc.selfwait",
						async run(wf) {
							await wf.waitForChild("self", wf.runId);
							return null;
						},
					},
					{
						name: "unit",
						async run() {
							executions++;
							return 42;
						},
					},
					{
						name: "owner",
						supervision: "drain",
						async run(wf) {
							const request = { runId: "shared", workflow: "unit", input: null };
							const first = await wf.startChild("first", request);
							await first.result();
							const second = await wf.startChild("second", request);
							await second.result();
							return "finished";
						},
					},
				],
				activities: {},
			});
			await inProc.startRun({ runId: "owner", workflow: "owner", input: null });
			expect(await inProc.waitForRun("owner", AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "finished",
			});
			expect(executions).toBe(1);
			await inProc.startRun({ runId: "sc-self", workflow: "sc.selfwait", input: null });
			const selfOutcome = await inProc.waitForRun("sc-self");
			expect(selfOutcome.status).toBe("failed");
			if (selfOutcome.status === "failed") {
				expect(selfOutcome.error.code).toBe("WAIT_CYCLE");
			}
		} finally {
			await inProc.close();
		}
	},
);

it("rejects mutual waits on the SQL engines", async () => {
	const sq = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 });
	try {
		sq.register({
			workflows: [
				{
					name: "cycle.wf",
					async run(wf, target: string) {
						await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
						await wf.waitForChild("wait-peer", target);
						return "ok";
					},
				},
			],
			activities: {},
		});
		await sq.startRun({ runId: "cyc-a", workflow: "cycle.wf", input: "cyc-b" });
		await sq.startRun({ runId: "cyc-b", workflow: "cycle.wf", input: "cyc-a" });
		await expect.poll(async () => (await sq.getRunRecord("cyc-a"))?.status).toBe("suspended");
		await expect.poll(async () => (await sq.getRunRecord("cyc-b"))?.status).toBe("suspended");
		await sq.sendSignal({ runId: "cyc-a", signal: "go", key: "k", payload: null });
		await sq.sendSignal({ runId: "cyc-b", signal: "go", key: "k", payload: null });
		const [outA, outB] = await Promise.all([
			sq.waitForRun("cyc-a", AbortSignal.timeout(5_000)),
			sq.waitForRun("cyc-b", AbortSignal.timeout(5_000)),
		]);
		const outcomes = [outA, outB];
		expect(
			outcomes.some(
				(o) => o.status === "failed" && (o.error.code === "WAIT_CYCLE" || o.error.message.includes("cycle")),
			),
		).toBe(true);
	} finally {
		await sq.close();
	}

	const pglite = new PGlite();
	const pg = await PostgresDurableEngine.open(fromPglite(pglite), { pollIntervalMs: 15, notifyChannel: false });
	try {
		pg.register({
			workflows: [
				{
					name: "pg.self",
					async run(wf) {
						await wf.waitForChild("self", wf.runId);
						return null;
					},
				},
				{
					name: "pg.cycle",
					async run(wf, target: string) {
						await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
						await wf.waitForChild("wait-peer", target);
						return "ok";
					},
				},
			],
			activities: {},
		});
		await pg.startRun({ runId: "pg-self-1", workflow: "pg.self", input: null });
		const out = await pg.waitForRun("pg-self-1", AbortSignal.timeout(5_000));
		expect(out.status).toBe("failed");
		if (out.status === "failed") expect(out.error.code).toBe("WAIT_CYCLE");

		await pg.startRun({ runId: "pg-cyc-a", workflow: "pg.cycle", input: "pg-cyc-b" });
		await pg.startRun({ runId: "pg-cyc-b", workflow: "pg.cycle", input: "pg-cyc-a" });
		await expect.poll(async () => (await pg.getRunRecord("pg-cyc-a"))?.status).toBe("suspended");
		await expect.poll(async () => (await pg.getRunRecord("pg-cyc-b"))?.status).toBe("suspended");
		await pg.sendSignal({ runId: "pg-cyc-a", signal: "go", key: "k", payload: null });
		await pg.sendSignal({ runId: "pg-cyc-b", signal: "go", key: "k", payload: null });
		const [pgOutA, pgOutB] = await Promise.all([
			pg.waitForRun("pg-cyc-a", AbortSignal.timeout(5_000)),
			pg.waitForRun("pg-cyc-b", AbortSignal.timeout(5_000)),
		]);
		expect([pgOutA, pgOutB].some((o) => o.status === "failed" && o.error.code === "WAIT_CYCLE")).toBe(true);
	} finally {
		await pg.close();
		await pglite.close();
	}
	expect(new WaitCycleError("a", "b").code).toBe("WAIT_CYCLE");
});

it.each(["in-process", "replay", "sqlite", "postgres"])(
	"includes the parent's automatic wait in cycle detection on %s",
	async (backend) => {
		const engine =
			backend === "in-process"
				? new InProcessEngine()
				: backend === "replay"
					? new ReplayTestEngine()
					: backend === "sqlite"
						? await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 })
						: await PostgresDurableEngine.open(fromPglite(new PGlite(), { ownsClient: true }), {
								ownsDb: true,
								pollIntervalMs: 15,
								notifyChannel: false,
							});
		try {
			engine.register({
				workflows: [
					{
						name: "start",
						async run(ctx, input) {
							await ctx.startChild("child", {
								runId: `${ctx.runId}-child`,
								workflow: "finish",
								input: ctx.runId,
								parentClosePolicy: input === "detached" ? "abandon" : "cancel",
							});
							return "done";
						},
					},
					{
						name: "finish",
						async run(ctx, input) {
							if (typeof input !== "string") throw new TypeError("Expected a parent run");
							if (input === "race") return (await waitForAnyChild(ctx, "any", [input])).runId;
							return (await ctx.waitForChild("wait", input)).status;
						},
					},
				],
				activities: {},
			});
			for (const runId of ["owned", "race", "detached"]) {
				await engine.startRun({ workflow: "start", runId, input: runId });
				expect(await engine.waitForRun(runId, AbortSignal.timeout(2500))).toMatchObject({
					status: "completed",
					value: "done",
				});
				const child = await engine.waitForRun(`${runId}-child`, AbortSignal.timeout(2500));
				expect(child).toMatchObject(
					runId === "detached"
						? { status: "completed", value: "completed" }
						: { status: "failed", error: { code: "WAIT_CYCLE" } },
				);
			}
		} finally {
			await engine.close();
		}
	},
);

it.each(["in-process", "replay"])("counts manual result readers when detecting cycles on %s", async (backend) => {
	const engine = backend === "in-process" ? new InProcessEngine() : new ReplayTestEngine();
	try {
		for (const origin of ["workflow", "activity"]) {
			const ready = Promise.withResolvers<void>();
			const parent = `${origin}-parent`;
			const child = `${origin}-child`;
			const request = { runId: child, workflow: child, input: null };
			engine.register({
				workflows: [
					{
						name: child,
						supervision: "manual",
						async run(ctx) {
							await ctx.waitForSignal("gate", [{ signal: "go", key: "k" }]);
							await ctx.waitForChild("back", parent);
							return null;
						},
					},
					{
						name: parent,
						supervision: "manual",
						async run(ctx) {
							if (origin === "activity") return ctx.step("join", origin, null);
							const handle = await ctx.startChild("first", request);
							const pending = handle.result();
							ready.resolve();
							return (await pending).status;
						},
					},
				],
				activities: {
					[origin]: async (_input, ctx) => {
						if (!ctx.startChild) throw new Error("Activity children unavailable");
						const handle = await ctx.startChild("second", request);
						const pending = handle.result();
						ready.resolve();
						return (await pending).status;
					},
				},
			});
			await engine.startRun({ runId: parent, workflow: parent, input: null });
			await ready.promise;
			await engine.sendSignal({ runId: child, signal: "go", key: "k", payload: null });
			expect(await engine.waitForRun(parent, AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: "failed",
			});
			expect(await engine.getRun(child)).toMatchObject({ status: "failed", error: { code: "WAIT_CYCLE" } });
		}
	} finally {
		await engine.close();
	}
});
