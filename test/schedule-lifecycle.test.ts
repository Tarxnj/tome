import assert from "node:assert/strict";
import { InProcessEngine } from "@tome/agent";
import { PGlite } from "@electric-sql/pglite";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { expect, it } from "vitest";

function openScheduleEngine(backend: string, now: () => number) {
	const options = { worker: false, now };
	return backend === "SQLite"
		? openNodeSqliteEngine(":memory:", options)
		: PostgresDurableEngine.open(fromPglite(new PGlite(), { ownsClient: true }), {
				...options,
				ownsDb: true,
			});
}

it.each(["memory", "SQLite", "PostgreSQL"])(
	"%s saves the schedule as submitted even if the caller reuses its inputs",
	async (backend) => {
		const now = () => 1000;
		const engine = backend === "memory" ? new InProcessEngine({ now }) : await openScheduleEngine(backend, now);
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
