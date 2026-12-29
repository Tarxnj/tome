import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { expect, it, vi } from "vitest";
import { PostgresConversationStore, PostgresDurableEngine } from "../src/index.ts";
import { suppressWrite, withDatabase } from "./database-fixture.ts";

it("keeps a timed-out signal closed until the operator resets its checkpoint", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		try {
			worker.register({
				workflows: [
					{
						name: "deadline",
						async run(wf) {
							await wf.waitForSignal("decide", [{ signal: "approve", key: "one" }], { deadlineMs: 0 });
							throw new Error("decision expired");
						},
					},
				],
				activities: {},
			});
			for (const runId of ["keep", "reset"]) {
				await worker.startRun({ runId, workflow: "deadline", input: null });
				expect(await worker.waitForRun(runId, AbortSignal.timeout(3000))).toMatchObject({
					status: "failed",
					error: { message: "decision expired" },
				});
			}
		} finally {
			await worker.close();
		}
		const client = await PostgresDurableEngine.open(db, { worker: false });
		try {
			const answer = (runId: string) => client.sendSignal({ runId, signal: "approve", key: "one", payload: true });
			expect(await client.requeueFailedRun("keep")).toBe(true);
			expect(await client.requeueFailedRun("reset", { resetJournal: true })).toBe(true);
			expect(await answer("reset")).toBe("delivered");
			expect(await answer("keep")).toBe("closed");
		} finally {
			await client.close();
		}
	});
});

it("rolls back a signal when its suspended run cannot wake", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { notifyChannel: false });
		const answer = { runId: "run", signal: "ready", key: "one", payload: 42 };
		try {
			worker.register({
				workflows: [{ name: "hold", run: (wf) => wf.waitForSignal("read", [{ signal: "ready", key: "one" }]) }],
				activities: {},
			});
			await worker.startRun({ runId: "run", workflow: "hold", input: null });
			await expect.poll(() => worker.getRunRecord("run")).toMatchObject({ status: "suspended" });
			const restore = await suppressWrite(db, "tome_engine_runs", "UPDATE");
			await expect(worker.sendSignal(answer)).rejects.toThrow(/signal/i);
			await restore();
			expect(await worker.sendSignal(answer)).toBe("delivered");
			expect(await worker.waitForRun("run", AbortSignal.timeout(3000))).toMatchObject({
				status: "completed",
				value: { value: 42 },
			});
		} finally {
			await worker.close();
		}
	});
});

it.each([false, true])("rejects a suppressed buffered signal in a transaction: %s", async (transaction) => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db, { prefix: "buffer_" });
		const changed = vi.fn();
		const stop = store.subscribeCommits(changed);
		const source = store.observationSource(async () => null);
		const revision = async () => (await source.read(BACKGROUND_CONTEXT)).cursor;
		const send = (value = true) =>
			transaction
				? store.transaction((tx) => tx.store.saveSignal("run", "ready", "answer", value))
				: store.saveSignal("run", "ready", "answer", value);
		try {
			const before = await revision();
			await db.exec(`CREATE FUNCTION suppress_signal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
CREATE TRIGGER refuse BEFORE INSERT ON buffer_signals FOR EACH ROW EXECUTE FUNCTION suppress_signal()`);
			await expect(send()).rejects.toThrow(/signal/i);
			expect((await db.query("SELECT * FROM buffer_signals")).rows).toEqual([]);
			expect(await revision()).toEqual(before);
			expect(changed).not.toHaveBeenCalled();
			await db.exec("DROP TRIGGER refuse ON buffer_signals");
			expect(await send()).toBe("delivered");
			expect(changed).toHaveBeenCalledOnce();
			const delivered = await revision();
			expect(delivered).not.toEqual(before);
			expect(await send(false)).toBe("duplicate");
			expect(await revision()).toEqual(delivered);
			expect(changed).toHaveBeenCalledOnce();
			const targets = [{ signal: "ready", key: "answer" }];
			expect(await store.consumeSignal("run", targets)).toEqual({
				kind: "signal",
				signal: "ready",
				key: "answer",
				value: true,
			});
			const consumed = await revision();
			expect(await send(false)).toBe("duplicate");
			expect(await revision()).toEqual(consumed);
			expect(changed).toHaveBeenCalledTimes(2);
			expect(await store.consumeSignal("run", targets)).toBeUndefined();
			await store.close();
			const reopened = await PostgresConversationStore.open(db, { prefix: "buffer_" });
			try {
				expect(await reopened.saveSignal("run", "ready", "answer", false)).toBe("duplicate");
				expect(await reopened.consumeSignal("run", targets)).toBeUndefined();
			} finally {
				await reopened.close();
			}
		} finally {
			stop();
			await store.close();
		}
	});
});
