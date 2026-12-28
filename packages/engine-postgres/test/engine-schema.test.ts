import { expect, it } from "vitest";
import { applyPostgresMigrations, PostgresDurableEngine, postgresEngineMigrations } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const workflow = "report";
const version = 2 ** 31;
const latest = Number.MAX_SAFE_INTEGER;
const definitions = {
	workflows: [version, latest].map((v) => ({ name: workflow, version: v, run: async () => v })),
	activities: {},
};

it("executes the selected large workflow version after migration and restart", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const runId = "upgrade";
		try {
			queue.register(definitions);
			await queue.startRun({ runId, workflow, version, input: null });
			expect((await queue.getRunRecord(runId))?.version).toBe(version);
			expect(await queue.migrateRun(runId, { toVersion: latest, migrate: () => ({}) })).toBe(true);
		} finally {
			await queue.close();
		}

		const worker = await PostgresDurableEngine.open(db);
		try {
			worker.register(definitions);
			expect(await worker.waitForRun(runId, AbortSignal.timeout(4000))).toEqual({
				status: "completed",
				value: latest,
			});
			expect((await worker.getRunRecord(runId))?.version).toBe(latest);
		} finally {
			await worker.close();
		}
	});
});

it("accepts the largest safe run limit and clears it on request", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { worker: false });
		try {
			const schedule = await engine.createSchedule({
				scheduleId: "daily",
				workflow,
				spec: { kind: "interval", everyMs: 1000 },
				input: null,
				maxRuns: Number.MAX_SAFE_INTEGER,
			});
			expect(schedule.maxRuns).toBe(Number.MAX_SAFE_INTEGER);
			await engine.updateSchedule(schedule.scheduleId, { maxRuns: null });
			expect(await engine.getSchedule(schedule.scheduleId)).not.toHaveProperty("maxRuns");
		} finally {
			await engine.close();
		}
	});
});

it("upgrades an existing schedule and stops at a run limit above the old integer range", async () => {
	await withDatabase(async (db) => {
		const prefix = "legacy_";
		await applyPostgresMigrations(db, "legacy_schema", postgresEngineMigrations(prefix).slice(0, 2));
		await db.exec(`INSERT INTO legacy_runs
			(run_id, workflow, version, input_json, status, output_json, created_at, updated_at)
			VALUES ('previous', 'report', 1, '42', 'completed', '7', 1, 2)`);
		await db.exec(`INSERT INTO legacy_schedules
			(schedule_id, spec_json, workflow, version, input_json, overlap, misfire,
			 last_run_id, next_run_at, run_count, created_at, updated_at)
			VALUES ('daily', '{"kind":"interval","everyMs":1000}', 'report', 1, '42', 'skip', 'fire_once',
			 'previous', 1001, 2147483647, 1, 2)`);

		const queue = await PostgresDurableEngine.open(db, { prefix, worker: false });
		const maxRuns = 2 ** 31;
		try {
			queue.register(definitions);
			expect(await queue.getRunRecord("previous")).toMatchObject({ version: 1, outcome: { value: 7 } });
			expect(await queue.getSchedule("daily")).toMatchObject({ version: 1, runCount: maxRuns - 1, input: 42 });
			await queue.updateSchedule("daily", { version: latest, maxRuns });
			expect((await queue.triggerSchedule("daily")).action).toBe("started");
		} finally {
			await queue.close();
		}
		const reopened = await PostgresDurableEngine.open(db, { prefix, worker: false });
		try {
			expect(await reopened.getSchedule("daily")).toMatchObject({
				version: latest,
				maxRuns,
				runCount: maxRuns,
				paused: true,
			});
			expect(await reopened.resumeSchedule("daily")).toBe(false);
			expect((await reopened.triggerSchedule("daily")).action).toBe("completed_cap");
			expect(await reopened.listRuns({ status: "queued" })).toMatchObject([{ version: latest, input: 42 }]);
		} finally {
			await reopened.close();
		}
	});
});

it("refuses a database with a recorded migration when no migrations are installed", async () => {
	await withDatabase(async (db) => {
		expect(await applyPostgresMigrations(db, "tome_version", [])).toBe(0);
		await applyPostgresMigrations(db, "tome_version", [{ version: 1, statements: [] }]);
		await expect(applyPostgresMigrations(db, "tome_version", [])).rejects.toThrow("newer than supported");
	});
});

it("rolls the schema change back when a trigger drops or alters the version", async () => {
	await withDatabase(async (db) => {
		const name = "revision";
		await applyPostgresMigrations(db, name, []);
		await db.exec(`CREATE FUNCTION skip_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
   CREATE TRIGGER skip BEFORE INSERT ON revision FOR EACH ROW EXECUTE FUNCTION skip_version()`);
		const first = { version: 1, statements: ["CREATE TABLE progress (amount INTEGER)"] };
		await expect(applyPostgresMigrations(db, name, [first])).rejects.toThrow("schema version");
		expect((await db.query("SELECT to_regclass('progress') AS saved")).rows).toEqual([{ saved: null }]);
		await db.exec("DROP TRIGGER skip ON revision");
		expect(await applyPostgresMigrations(db, name, [first])).toBe(1);
		await db.exec(`CREATE FUNCTION wrong_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.version := OLD.version; RETURN NEW; END $$;
   CREATE TRIGGER wrong BEFORE UPDATE ON revision FOR EACH ROW EXECUTE FUNCTION wrong_version()`);
		const second = { version: 2, statements: ["INSERT INTO progress VALUES (2)"] };
		await expect(applyPostgresMigrations(db, name, [first, second])).rejects.toThrow("schema version");
		expect((await db.query("SELECT * FROM progress")).rows).toEqual([]);
		await db.exec("DROP TRIGGER wrong ON revision");
		expect(await applyPostgresMigrations(db, name, [first, second])).toBe(2);
		expect((await db.query("SELECT * FROM progress")).rows).toEqual([{ amount: 2 }]);
	});
});

it("uses the submitted PostgreSQL migration plan even when the database is busy", async () => {
	await withDatabase(async (db) => {
		const first = { version: 2, statements: ["CREATE TABLE profile (id INTEGER)"] };
		const steps = [first];
		const pending = applyPostgresMigrations(db, "revision", steps);
		first.statements[0] = "SELECT 1";
		first.version = 3;
		steps.push({ version: 4, statements: [] });
		expect(await pending).toBe(2);
		expect((await db.query("SELECT id FROM profile")).rows).toEqual([]);
	});
});

it("refuses invalid migration versions before executing any SQL from the plan", async () => {
	await withDatabase(async (db) => {
		for (const versions of [[0], [-1], [1.1], [Number.NaN], [2 ** 31], [1, 1], [3, 1]]) {
			await expect(
				applyPostgresMigrations(
					db,
					"revision",
					versions.map((version) => ({ version, statements: ["BAD STATEMENT"] })),
				),
			).rejects.toThrow("migration versions");
		}
		await applyPostgresMigrations(db, "revision", []);
		await db.exec("INSERT INTO revision VALUES (1,-1)");
		await expect(applyPostgresMigrations(db, "revision", [])).rejects.toThrow("schema version");
	});
});

it("uses one migration lock for different spellings of the same unquoted table", async () => {
	await withDatabase(async (db) => {
		const locks: unknown[] = [];
		const migrate = (table: string) =>
			applyPostgresMigrations(
				{
					...db,
					transaction: (run) =>
						db.transaction(async (tx) => {
							const version = await run(tx);
							const { rows } = await tx.query(
								"SELECT classid, objid, objsubid FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()",
							);
							expect(rows).toHaveLength(1);
							locks.push(rows[0]);
							return version;
						}),
				},
				table,
				[{ version: 1, statements: ["CREATE TABLE profile (id INTEGER)"] }],
			);
		expect(await migrate("message_schema")).toBe(1);
		expect(await migrate("Message_Schema")).toBe(1);
		expect(locks[0]).toEqual(locks[1]);
	});
});
