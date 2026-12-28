import { expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { PostgresConversationStore, PostgresDurableEngine } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const job = { workflow: "mail", runId: "a", input: null };
const next = { ...job, runId: "b" };
const action = { name: "mail", run: async () => null };
const definitions = { workflows: [action], activities: {} };
const client = { worker: false, notifyChannel: false } as const;
const signal = { signal: "status", key: "install", payload: null, runId: job.runId };

it("rejects writes after shutdown and stops polling task graphs", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, client);
		const store = await PostgresConversationStore.open(db);
		const tasks = worker.taskGraphSource();
		expect(await worker.cancelRun("missing")).toBe("not_found");
		expect(await worker.sendSignal(signal)).toBe("not_found");
		await expect(worker.startRun({ ...job, version: 2 })).rejects.toThrow("Unknown workflow: mail v2");
		worker.register(definitions);
		await worker.startRun(job);
		expect(await worker.listRuns()).toMatchObject([{ runId: "a", status: "queued" }]);
		await worker.close();
		expect(() => worker.register(definitions)).toThrow("closed");
		await expect(tasks.read(BACKGROUND_CONTEXT)).rejects.toThrow("closed");
		await expect(worker.startRun(job)).rejects.toThrow("closed");
		await expect(worker.startRunForOwner("a", next)).rejects.toThrow("closed");
		await expect(store.transaction((tx) => worker.startRunInTransaction(tx, job))).rejects.toThrow("closed");
		await expect(worker.migrateRun("a", { toVersion: 2, migrate: () => ({}) })).rejects.toThrow("closed");
		await expect(worker.cancelRun("a")).rejects.toThrow("closed");
		await expect(worker.requeueFailedRun("a")).rejects.toThrow("closed");
		expect(await worker.sendSignal(signal)).toBe("closed");
		expect(await worker.recover()).toBe(0);
		await worker.drive();
		expect(await worker.getRunRecord("a")).toMatchObject({ status: "queued" });
	});
});

it("links owned children once, reports restarts and checks the calling transaction before locking", async () => {
	await withDatabase(async (db) => {
		const start = vi.fn();
		const worker = await PostgresDurableEngine.open(db, {
			...client,
			terminalParticipants: [{ beforeStart: start, beforeTerminal: () => {} }],
		});
		try {
			const store = await PostgresConversationStore.open(db);
			const foreign = await PostgresConversationStore.open({ ...db });
			worker.register(definitions);
			await worker.startRun(job);
			expect(await worker.canOwnConversation("a")).toBe(true);
			expect(await foreign.transaction((tx) => worker.canOwnConversation("a", tx.scope))).toBeUndefined();
			expect(await store.transaction((tx) => worker.startRunInTransaction(tx, job))).toEqual({
				runId: "a",
				created: false,
			});
			expect(await worker.startRunForOwner("a", next)).toMatchObject({ created: true });
			expect(await worker.startRunForOwner("a", next)).toMatchObject({ created: false });
			expect(start.mock.calls.map((call) => call[0])).toEqual([
				{ runId: "a", workflow: "mail" },
				{ runId: "b", workflow: "mail", parentRunId: "a" },
			]);
			await db.exec(`UPDATE tome_engine_runs SET status='failed' WHERE run_id='b'`);
			expect(await worker.requeueFailedRun("b")).toBe(true);
			expect(start.mock.calls.at(-1)?.[0]).toMatchObject({ runId: "b", parentRunId: "a", restart: true });
			await db.exec(
				`UPDATE tome_engine_runs SET status='completing',supervision='drain',completion_json='{"status":"completed","value":true}' WHERE run_id='a'`,
			);
			expect(await worker.canOwnConversation("a")).toBe(false);
			await worker.startRunForOwner("a", { ...job, runId: "later" });
			expect(await worker.getRunRecord("later")).toMatchObject({ status: "queued", parentRunId: "a" });
		} finally {
			await worker.close();
		}
	});
});

it("unsubscribes cleanly when a second lookup loses a race to deletion, abort or a read error", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, client);
		try {
			worker.register(definitions);
			await worker.startRun(job);
			const get = vi.spyOn(worker, "getRun");
			get.mockResolvedValueOnce({ status: "running" }).mockResolvedValueOnce(undefined);
			await expect(worker.waitForRun("a")).rejects.toThrow("Unknown run: a");
			for (const abort of [true, false]) {
				const start = Promise.withResolvers<void>();
				const lookup = Promise.withResolvers<never>();
				const controller = new AbortController();
				get.mockResolvedValueOnce({ status: "running" }).mockImplementationOnce(() => {
					start.resolve();
					return lookup.promise;
				});
				const waiting = worker.waitForRun("a", controller.signal);
				await start.promise;
				if (abort) controller.abort(null);
				lookup.reject(new Error("lost connection"));
				await expect(waiting).rejects.toThrow(abort ? "Aborted" : "lost connection");
			}
			expect(await worker.cancelRun("a")).toBe("cancelled");
			expect(await worker.waitForRun("a")).toMatchObject({ status: "cancelled" });
		} finally {
			await worker.close();
		}
	});
});

it("leaves an expired run untouched if its recovery write fails", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { ...client, maxReclaims: 0 });
		worker.register(definitions);
		try {
			await worker.startRun(job);
			await db.exec(`UPDATE tome_engine_runs SET status='running',lease_expires_at=0;
 CREATE FUNCTION refuse_changes() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
 CREATE TRIGGER refuse BEFORE UPDATE OF reclaim_count ON tome_engine_runs FOR EACH ROW EXECUTE FUNCTION refuse_changes();
 CREATE TRIGGER refuse BEFORE INSERT ON tome_engine_schedules FOR EACH ROW EXECUTE FUNCTION refuse_changes()`);
			await expect(worker.recover()).rejects.toThrow("changed during recovery");
			await expect(
				worker.createSchedule({
					scheduleId: "job",
					workflow: "mail",
					spec: { kind: "interval", everyMs: 1000 },
					input: null,
				}),
			).rejects.toThrow("save schedule");
			expect(await worker.getRunRecord("a")).toMatchObject({ status: "running" });
		} finally {
			await worker.close();
		}
	});
});
