import assert from "node:assert/strict";
import { InProcessEngine } from "@tome/agent";
import { PGlite } from "@electric-sql/pglite";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { expect, it, vi } from "vitest";

function openScheduleEngine(
	backend: string,
	now: () => number,
	{ worker = false, ...extra }: { worker?: boolean; uuid?: () => string } = {},
) {
	const options = { now, ...extra };
	if (backend === "memory") return new InProcessEngine(options);
	return backend === "SQLite"
		? openNodeSqliteEngine(":memory:", { ...options, worker, hostTimers: false })
		: PostgresDurableEngine.open(fromPglite(new PGlite(), { ownsClient: true }), {
				...options,
				worker,
				ownsDb: true,
			});
}

it.each(["memory", "SQLite", "PostgreSQL"])(
	"%s saves the schedule as submitted even if the caller reuses its inputs",
	async (backend) => {
		const now = () => 1000;
		const engine = await openScheduleEngine(backend, now);
		try {
			const request = {
				scheduleId: "briefing",
				workflow: "report",
				input: { day: 1 },
				metadata: { owner: "alex" },
				spec: { kind: "interval" as const, everyMs: 100 },
			};
			const pending = engine.createSchedule(request);
			request.spec.everyMs = 500;
			request.input.day = 2;
			request.workflow = "changed";
			request.metadata.owner = "sam";
			expect.soft(await pending).toMatchObject({
				workflow: "report",
				spec: { everyMs: 100 },
				nextRunAt: 1100,
				input: { day: 1 },
				metadata: { owner: "alex" },
			});
			const patch = { spec: request.spec, workflow: "report", input: request.input, metadata: request.metadata };
			const updating = engine.updateSchedule("briefing", patch);
			patch.workflow = " ";
			patch.spec.everyMs = 800;
			patch.input.day = 3;
			patch.metadata.owner = "mia";
			const updated = await updating;
			expect(updated).toMatchObject({
				workflow: "report",
				spec: { everyMs: 500 },
				nextRunAt: 1500,
				input: { day: 2 },
				metadata: { owner: "sam" },
			});
			expect(await engine.getSchedule("briefing")).toEqual(updated);
		} finally {
			await engine.close();
		}
	},
);

it.each(["memory", "SQLite", "PostgreSQL"])(
	"%s filters schedules and refuses edits after shutdown",
	async (backend) => {
		const engine = await openScheduleEngine(backend, () => 1000);
		const plan = {
			scheduleId: "beta",
			spec: { kind: "interval", everyMs: 60_000 },
			workflow: "report",
			input: { day: 1 },
			paused: true,
		} as const;
		try {
			const initial = await engine.createSchedule(plan);
			expect(await engine.createSchedule({ ...plan, input: null })).toEqual(initial);
			await engine.createSchedule({ ...plan, scheduleId: "alpha", paused: false });
			await engine.createSchedule({ ...plan, scheduleId: "gamma", workflow: "summary" });
			expect((await engine.listSchedules()).map((s) => s.scheduleId)).toEqual(["alpha", "beta", "gamma"]);
			expect(await engine.listSchedules({ paused: true, workflow: "report" })).toEqual([initial]);
			class Filter {
				#read = false;
				get workflow() {
					if (this.#read) throw new Error("Filter already read");
					this.#read = true;
					return "summary";
				}
			}
			expect((await engine.listSchedules(new Filter())).map((s) => s.scheduleId)).toEqual(["gamma"]);
			expect((await engine.listSchedules({ paused: false })).map((s) => s.scheduleId)).toEqual(["alpha"]);
			expect(await engine.resumeSchedule("alpha")).toBe(false);
			expect(await engine.pauseSchedule("beta")).toBe(false);
			expect(await engine.deleteSchedule("missing")).toBe(false);
			expect(await engine.updateSchedule("missing", { paused: true })).toBeUndefined();
			await expect(engine.triggerSchedule("missing")).rejects.toThrow(/schedule/i);
		} finally {
			await engine.close();
		}
		await expect(engine.createSchedule(plan)).rejects.toThrow(/closed/i);
		await expect(engine.updateSchedule("beta", { paused: false })).rejects.toThrow(/closed/i);
		await expect(engine.pauseSchedule("alpha")).rejects.toThrow(/closed/i);
		await expect(engine.resumeSchedule("beta")).rejects.toThrow(/closed/i);
		await expect(engine.triggerSchedule("alpha")).rejects.toThrow(/closed/i);
		await expect(engine.deleteSchedule("gamma")).rejects.toThrow(/closed/i);
	},
);

it.each(["memory", "SQLite", "PostgreSQL"])(
	"%s keeps the previous run and remaining budget if a manual replacement cannot start",
	async (backend) => {
		let key = "first";
		const engine = await openScheduleEngine(backend, () => 1000, { uuid: () => key });
		const id = "briefing";
		try {
			engine.register({
				workflows: [{ name: "report", run: (wf) => wf.waitForSignal("wait", [{ signal: "ack", key: "ready" }]) }],
				activities: {},
			});
			await engine.createSchedule({
				scheduleId: id,
				spec: { kind: "interval", everyMs: 60_000 },
				workflow: "report",
				overlap: "cancel_previous",
				maxRuns: 2,
				input: null,
			});
			const first = await engine.triggerSchedule(id);
			assert(first.runId);
			const before = await engine.getSchedule(id);
			await engine.updateSchedule(id, { workflow: "missing" });
			key = "unavailable";
			await expect(engine.triggerSchedule(id)).rejects.toThrow(/workflow/i);
			expect(await engine.getRun(first.runId)).toMatchObject({ status: "running" });
			await engine.updateSchedule(id, { workflow: "report" });
			key = "first";
			await expect(engine.triggerSchedule(id)).rejects.toThrow(/run ID/i);
			expect(await engine.getSchedule(id)).toEqual(before);
			expect(await engine.getRun(first.runId)).toMatchObject({ status: "running" });
			key = "second";
			const retry = await engine.triggerSchedule(id);
			expect(retry.action).toBe("started");
			expect(retry.runId).not.toBe(first.runId);
			expect(await engine.waitForRun(first.runId)).toMatchObject({ status: "cancelled" });
			expect(await engine.getSchedule(id)).toMatchObject({ lastRunId: retry.runId, runCount: 2, paused: true });
		} finally {
			await engine.close();
		}
	},
);

it.each(["memory", "SQLite", "PostgreSQL"])(
	"%s skips an occupied timer ID without adopting or cancelling another run",
	async (backend) => {
		let clock = 1000;
		if (backend === "memory") vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const engine = await openScheduleEngine(backend, () => clock, { worker: true });
		const tick = async () => {
			clock += 100;
			if (engine instanceof InProcessEngine) await vi.advanceTimersByTimeAsync(100);
			else await engine.drive();
		};
		try {
			engine.register({
				workflows: [{ name: "report", run: (wf) => wf.waitForSignal("wait", [{ signal: "ack", key: "ready" }]) }],
				activities: {},
			});
			const id = "briefing";
			const occupied = "sched:briefing:1100";
			await engine.startRun({ runId: occupied, workflow: "report", input: "unrelated" });
			await engine.createSchedule({
				scheduleId: id,
				spec: { kind: "interval", everyMs: 100 },
				workflow: "report",
				overlap: "cancel_previous",
				maxRuns: 2,
				input: null,
			});
			const first = await engine.triggerSchedule(id);
			assert(first.runId);
			await tick();
			expect(await engine.getSchedule(id)).toMatchObject({
				lastRunId: first.runId,
				lastRunAt: 1000,
				runCount: 1,
				nextRunAt: 1200,
			});
			expect(await engine.getRun(first.runId)).toMatchObject({ status: "running" });
			await tick();
			expect(await engine.getSchedule(id)).toMatchObject({ lastRunAt: 1200, runCount: 2, paused: true });
			expect(await engine.getRun(occupied)).toMatchObject({ status: "running" });
		} finally {
			vi.useRealTimers();
			await engine.close();
		}
	},
);

it.each(["SQLite", "PostgreSQL"])("%s honors schedule changes, manual overlap and run limits", async (backend) => {
	let clock = 1000;
	const engine = await openScheduleEngine(backend, () => clock);
	try {
		engine.register({
			workflows: [
				{
					name: "report",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		const id = "briefing";
		const initial = {
			scheduleId: id,
			spec: { kind: "interval", everyMs: 100 },
			workflow: "report",
			maxRuns: 2,
			input: { day: 1 },
			paused: true,
		} as const;
		const saved = await engine.createSchedule(initial);
		expect(await engine.createSchedule({ ...initial, input: null })).toEqual(saved);
		expect(await engine.listSchedules({ workflow: "report", paused: true })).toEqual([saved]);
		expect(await engine.listSchedules({ workflow: "other", paused: true })).toEqual([]);
		expect(await engine.pauseSchedule(id)).toBe(false);
		expect(await engine.resumeSchedule(id)).toBe(true);
		expect(await engine.resumeSchedule(id)).toBe(false);
		expect((await engine.getSchedule(id))?.nextRunAt).toBe(1100);
		clock += 50;
		expect((await engine.updateSchedule(id, { input: { day: 2 }, metadata: { team: "app" } }))?.nextRunAt).toBe(1100);
		expect(await engine.pauseSchedule(id)).toBe(true);
		expect((await engine.getSchedule(id))?.nextRunAt).toBeUndefined();
		expect(
			await engine.updateSchedule(id, { paused: false, spec: { kind: "interval", everyMs: 400 } }),
		).toMatchObject({ input: { day: 2 }, metadata: { team: "app" }, nextRunAt: 1450 });
		const first = await engine.triggerSchedule(id);
		assert(first.runId);
		expect(first.action).toBe("started");
		expect((await engine.triggerSchedule(id)).action).toBe("skipped_overlap");
		await engine.updateSchedule(id, { overlap: "cancel_previous" });
		expect((await engine.triggerSchedule(id)).action).toBe("started");
		expect((await engine.getRun(first.runId))?.status).toBe("cancelled");
		expect((await engine.triggerSchedule(id)).action).toBe("completed_cap");
		expect(await engine.resumeSchedule(id)).toBe(false);
		expect(await engine.getSchedule(id)).toMatchObject({ paused: true, runCount: 2 });
		await engine.updateSchedule(id, { maxRuns: null, metadata: null });
		expect(await engine.resumeSchedule(id)).toBe(true);
		expect((await engine.getSchedule(id))?.metadata).toBeUndefined();
		expect(await engine.deleteSchedule(id)).toBe(true);
		expect(await engine.deleteSchedule(id)).toBe(false);
		expect(await engine.updateSchedule(id, { paused: true })).toBeUndefined();
		expect(await engine.listSchedules()).toEqual([]);
		await expect(engine.triggerSchedule(id)).rejects.toThrow(/schedule/i);
	} finally {
		await engine.close();
	}
});

it.each(["memory", "SQLite", "PostgreSQL"])(
	"%s never addresses a different schedule after encoding",
	async (backend) => {
		const engine = await openScheduleEngine(backend, () => 1000);
		const scheduleId = "daily\ufffd";
		const workflow = "report\ufffd";
		const request = {
			scheduleId,
			spec: { kind: "interval", everyMs: 1000 },
			workflow,
			input: "original",
			paused: true,
		} as const;
		try {
			engine.register({ workflows: [{ name: workflow, run: async () => null }], activities: {} });
			const saved = await engine.createSchedule(request);
			for (const suffix of ["\ud800", "\0"]) {
				const id = `daily${suffix}`;
				const name = `report${suffix}`;
				await expect.soft(engine.createSchedule({ ...request, scheduleId: id })).rejects.toThrow(/schedule/i);
				await expect.soft(engine.getSchedule(id)).rejects.toThrow(/schedule/i);
				await expect.soft(engine.listSchedules({ workflow: name })).rejects.toThrow(/workflow/i);
				await expect.soft(engine.updateSchedule(id, { input: "edited" })).rejects.toThrow(/schedule/i);
				await expect.soft(engine.updateSchedule(scheduleId, { workflow: name })).rejects.toThrow(/workflow/i);
				await expect.soft(engine.resumeSchedule(id)).rejects.toThrow(/schedule/i);
				await expect.soft(engine.pauseSchedule(id)).rejects.toThrow(/schedule/i);
				await expect.soft(engine.triggerSchedule(id)).rejects.toThrow(/schedule/i);
				await expect.soft(engine.deleteSchedule(id)).rejects.toThrow(/schedule/i);
			}
			expect(await engine.listSchedules({ workflow })).toEqual([saved]);
			expect(await engine.listRunRecords()).toEqual([]);
		} finally {
			await engine.close();
		}
	},
);
