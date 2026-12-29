import type { DurableEngine } from "@tome/core/engine";
import { expect } from "vitest";
import { expectPresent } from "./expect-present.ts";

type Driver<Sql> = {
	transaction<T>(callback: (tx: Sql) => Promise<T>): Promise<T>;
};

/** Run the next transaction twice, rolling back the first attempt after its callback completes. */
export function retryTransaction<Sql>(db: Driver<Sql>, betweenAttempts?: () => Promise<unknown>) {
	const transaction = db.transaction.bind(db);
	db.transaction = async (callback) => {
		db.transaction = transaction;
		const conflict = new Error("serialization conflict");
		try {
			await transaction(async (tx) => {
				await callback(tx);
				throw conflict;
			});
		} catch (error) {
			if (error !== conflict) throw error;
		}
		await betweenAttempts?.();
		return transaction(callback);
	};
}

type Scheduler = Required<
	Pick<DurableEngine, "createSchedule" | "updateSchedule" | "triggerSchedule" | "cancelRun" | "waitForRun">
>;

export async function checkRetriedSchedule<Sql>(db: Driver<Sql>, engine: Scheduler) {
	const scheduleId = "daily";
	await engine.createSchedule({
		scheduleId,
		workflow: "report",
		input: null,
		spec: { kind: "interval", everyMs: 1000 },
		overlap: "cancel_previous",
	});
	const first = expectPresent((await engine.triggerSchedule(scheduleId)).runId);
	const waiting = engine.waitForRun(first, AbortSignal.timeout(3000));
	retryTransaction(db, () => engine.updateSchedule(scheduleId, { overlap: "skip" }));
	const retry = await engine.triggerSchedule(scheduleId);
	await engine.cancelRun(first, "operator");
	expect(await waiting).toEqual({ status: "cancelled", reason: "operator" });
	expect(retry.action).toBe("skipped_overlap");
}
