import type { WorkflowContext } from "@tome/core/engine";
import type { SqliteValue } from "@tome/kit/sqlite";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it, vi } from "vitest";
import { expectCapability } from "../../../test/expect-present.ts";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

it("reclaims the run after its worker fails to read the replay journal", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const failure = new Error("Journal temporarily unavailable");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		leaseMs: 500,
		pollIntervalMs: 20,
		onError: (error) => errors.push(error),
	});
	const read = db.all.bind(db);
	let failed = false;
	const reads = vi
		.spyOn(db, "all")
		.mockImplementation(async <T extends object>(sql: string, ...args: SqliteValue[]): Promise<T[]> => {
			if (!failed && sql.includes("FROM tome_engine_journal WHERE run_id = ?")) {
				failed = true;
				throw failure;
			}
			return read<T>(sql, ...args);
		});
	try {
		let calls = 0;
		engine.register({
			workflows: [{ name: "read-recovery", run: (wf) => wf.step("work", "work", null) }],
			activities: { work: async () => ++calls },
		});
		await engine.startRun({ workflow: "read-recovery", runId: "one", input: null });
		expect(await engine.waitForRun("one", AbortSignal.timeout(3000))).toEqual({ status: "completed", value: 1 });
		expect(errors).toContain(failure);
		expect(calls).toBe(1);
	} finally {
		reads.mockRestore();
		await engine.close();
		await db.close();
	}
});

it("rejects non-finite worker settings before accepting work", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		for (const key of ["concurrency", "pollIntervalMs", "leaseMs", "heartbeatThrottleMs"] as const) {
			for (const value of [NaN, Infinity, -Infinity])
				await expect(SqliteDurableEngine.open(db, { [key]: value, worker: false })).rejects.toThrow(key);
		}
	} finally {
		await db.close();
	}
});

it("paginates one queue and rejects migrations of cancelled runs", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { worker: false, workerId: "recovery" });
	expect(engine.workerId).toBe("recovery");
	try {
		engine.register({ workflows: [{ name: "collect", run: async () => null }], activities: {} });
		for (const runId of ["a", "b", "c"])
			await engine.startRun({
				runId,
				workflow: "collect",
				concurrencyKey: runId === "b" ? "other" : "target",
				input: null,
			});
		const page = await engine.listRuns({ concurrencyKey: "target", limit: 1 });
		expect(page.next).toBe("a");
		expect(
			(await engine.listRuns({ concurrencyKey: "target", cursor: page.next ?? "" })).items.map((r) => r.runId),
		).toEqual(["c"]);
		await expect(engine.migrateRun("a", { toVersion: 0, migrate: (ctx) => ({ input: ctx.input }) })).rejects.toThrow(
			/positive integer/,
		);
		await engine.cancelRun("a");
		await expect(engine.migrateRun("a", { toVersion: 2, migrate: (ctx) => ({ input: ctx.input }) })).rejects.toThrow(
			/only queued or suspended/,
		);
		await expect(engine.waitForRun("never", AbortSignal.timeout(1000))).rejects.toThrow(/Unknown run/);
	} finally {
		await engine.close();
		await db.close();
	}
});

it.each(["cancel", "close"])("does not invoke a tool after %s during its retry-state read", async (action) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db);
	const reading = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	const invoke = vi.fn(async () => "sent");
	const read = db.get.bind(db);
	const gate = vi
		.spyOn(db, "get")
		.mockImplementation(async <T extends object>(sql: string, ...args: SqliteValue[]): Promise<T | undefined> => {
			const result = await read<T>(sql, ...args);
			if (sql.includes("FROM tome_engine_step_attempts")) {
				reading.resolve();
				await resume.promise;
			}
			return result;
		});
	const registration = {
		workflows: [
			{
				name: "send",
				async run(wf: WorkflowContext) {
					wf.signal.addEventListener("abort", () => stopped.resolve(), { once: true });
					return wf.step("send", "deliver", null);
				},
			},
		],
		activities: { deliver: invoke },
	};
	try {
		engine.register(registration);
		await engine.startRun({ runId: "one", workflow: "send", input: null });
		await reading.promise;
		const done = action === "cancel" ? engine.cancelRun("one", "withdrawn") : engine.close();
		await stopped.promise;
		resume.resolve();
		await done;
		expect(invoke).not.toHaveBeenCalled();
		if (action === "cancel") {
			expect(await engine.waitForRun("one")).toEqual({ status: "cancelled", reason: "withdrawn" });
		} else {
			const next = await SqliteDurableEngine.open(db);
			try {
				next.register(registration);
				expect(await next.waitForRun("one", AbortSignal.timeout(2000))).toEqual({
					status: "completed",
					value: "sent",
				});
				expect(invoke).toHaveBeenCalledTimes(1);
			} finally {
				await next.close();
			}
		}
	} finally {
		resume.resolve();
		gate.mockRestore();
		await engine.close();
		await db.close();
	}
});

it.each(["journal", "step_attempts"])("does not commit a fallback after a failed %s lookup", async (table) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		leaseMs: 500,
		pollIntervalMs: 20,
		onError: (e) => errors.push(e),
	});
	const read = db.get.bind(db);
	const failure = new Error("storage offline");
	let injected = false;
	const spy = vi.spyOn(db, "get").mockImplementation(async <T extends object>(sql: string, ...args: SqliteValue[]) => {
		if (!injected && sql.includes(`FROM tome_engine_${table} WHERE run_id = ? AND step_key = ?`)) {
			injected = true;
			throw failure;
		}
		return read<T>(sql, ...args);
	});
	try {
		const work = vi.fn(async () => "delivered");
		engine.register({
			workflows: [{ name: "recover", run: (wf) => wf.step("send", "work", null).catch(() => "fallback") }],
			activities: { work },
		});
		await engine.startRun({ runId: "r", workflow: "recover", input: null });
		const result = await engine.waitForRun("r", AbortSignal.timeout(3000));
		expect(injected).toBe(true);
		expect(result).toEqual({ status: "completed", value: "delivered" });
		expect(work).toHaveBeenCalledTimes(1);
		expect(errors).toContainEqual(expect.objectContaining({ cause: failure }));
	} finally {
		spy.mockRestore();
		await engine.close();
		await db.close();
	}
});

it.each(["one", "any"])("recovers a failed dependency read when waiting for %s child", async (choice) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		ownsDb: true,
		pollIntervalMs: 10,
		onError: (error) => errors.push(error),
	});
	const read = db.get.bind(db);
	const failure = new Error("Dependency read interrupted");
	const spy = vi.spyOn(db, "get").mockImplementation(async <T extends object>(sql: string, ...args: SqliteValue[]) => {
		if (sql.includes("WITH RECURSIVE dependents")) {
			spy.mockRestore();
			throw failure;
		}
		return read<T>(sql, ...args);
	});
	try {
		engine.register({
			workflows: [
				{ name: "child", run: (wf) => wf.waitForSignal("hold", [{ signal: "go", key: "k" }]) },
				{
					name: "watch",
					async run(wf) {
						try {
							const outcome =
								choice === "one"
									? await wf.waitForChild("wait", "child")
									: (await expectCapability(wf, "waitForAnyChild").waitForAnyChild("wait", ["child"])).outcome;
							return outcome.status;
						} catch {
							return "fallback";
						}
					},
				},
			],
			activities: {},
		});
		await engine.startRun({ runId: "child", workflow: "child", input: null });
		await engine.startRun({ runId: "watch", workflow: "watch", input: null });
		await engine.drive({ signal: AbortSignal.timeout(3000) });
		expect((await engine.getRunRecord("watch"))?.status).toBe("suspended");
		expect(errors).toContainEqual(expect.objectContaining({ cause: failure }));
		await engine.sendSignal({ runId: "child", signal: "go", key: "k", payload: true });
		await engine.drive();
		expect(await engine.getRun("watch")).toEqual({ status: "completed", value: "completed" });
	} finally {
		spy.mockRestore();
		await engine.close();
	}
});

it("rejects malformed cancellation and supervision fields instead of reporting unchecked defaults", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db);
	try {
		engine.register({ activities: {}, workflows: [{ name: "flag", run: async () => true }] });
		await engine.startRun({ workflow: "flag", runId: "flag", input: null });
		expect((await engine.waitForRun("flag")).status).toBe("completed");
		for (const [cancel, supervision] of [
			[2, null],
			[0, "typo"],
		] as const) {
			await db.run(
				"UPDATE tome_engine_runs SET cancel_requested=?,supervision=? WHERE run_id='flag'",
				cancel,
				supervision,
			);
			await expect(engine.getRunRecord("flag")).rejects.toThrow(/cancellation|supervision/i);
		}
	} finally {
		await engine.close();
		await db.close();
	}
});

it("refuses a damaged journal status, event kind or nonfinite payload during inspection", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db);
	try {
		engine.register({ activities: {}, workflows: [{ name: "clock", run: async (wf) => wf.now("tick") }] });
		await engine.startRun({ workflow: "clock", runId: "clock", input: null });
		expect((await engine.waitForRun("clock")).status).toBe("completed");
		const [event] = await engine.getRunHistory("clock");
		expect(event?.kind).toBe("now");
		for (const [kind, status, value] of [
			["now", "unknown", "1"],
			["other", "ok", "1"],
			["now", "ok", "[1e900]"],
		] as const) {
			await db.run(
				"UPDATE tome_engine_journal SET kind=?,status=?,value_json=? WHERE run_id='clock'",
				kind,
				status,
				value,
			);
			await expect(engine.getRunHistory("clock")).rejects.toThrow(/journal|JSON/i);
		}
	} finally {
		await engine.close();
		await db.close();
	}
});
