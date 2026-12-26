import { PGlite } from "@electric-sql/pglite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { expect, it } from "vitest";

it.each(["SQLite", "PostgreSQL"])("%s shares a single shutdown with an activity's abort handler", async (backend) => {
	const worker =
		backend === "PostgreSQL"
			? await PostgresDurableEngine.open(fromPglite(new PGlite(), { ownsClient: true }), { ownsDb: true })
			: await SqliteDurableEngine.open(await openNodeSqliteDatabase(":memory:"), { ownsDb: true });
	const started = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	let joined: Promise<void> | undefined;
	try {
		worker.register({
			workflows: [{ name: "drain", run: (wf) => wf.step("gate", "gate", null) }],
			activities: {
				async gate(_args, ctx) {
					ctx.signal.addEventListener(
						"abort",
						() => {
							joined = worker.close();
							stopped.resolve();
						},
						{ once: true },
					);
					started.resolve();
					await stopped.promise;
					return null;
				},
			},
		});
		await worker.startRun({ runId: "closing", workflow: "drain", input: null });
		await started.promise;
		const first = worker.close();
		await first;
		await joined;
		expect(joined).toBe(first);
	} finally {
		stopped.resolve();
		await worker.close();
	}
});

it.each(["SQLite", "PostgreSQL"])(
	"%s stops an activity when another worker takes the lease and recovers once",
	async (backend) => {
		const db =
			backend === "PostgreSQL"
				? fromPglite(new PGlite(), { ownsClient: true })
				: await openNodeSqliteDatabase(":memory:");
		const options = { pollIntervalMs: 20, leaseMs: 450, workerId: "original", now: () => 1000 };
		const engine =
			"query" in db ? await PostgresDurableEngine.open(db, options) : await SqliteDurableEngine.open(db, options);
		const update = async (fields: string) => {
			const query = `UPDATE tome_engine_runs SET ${fields} WHERE run_id='leased'`;
			if ("query" in db) await db.query(query);
			else await db.run(query);
		};
		const started = Promise.withResolvers<void>();
		const cancelled = Promise.withResolvers<void>();
		let attempts = 0;
		try {
			engine.register({
				workflows: [{ name: "dispatch", run: async (wf) => wf.step("work", "deliver", null) }],
				activities: {
					deliver: async (_, ctx) => {
						if (++attempts === 1) {
							started.resolve();
							await new Promise<void>((_, reject) =>
								ctx.signal.addEventListener(
									"abort",
									() => {
										cancelled.resolve();
										reject(ctx.signal.reason);
									},
									{ once: true },
								),
							);
						}
						return "delivered";
					},
				},
			});
			await engine.startRun({ runId: "leased", workflow: "dispatch", input: null });
			await started.promise;
			await update("lease_owner='replacement',lease_epoch=lease_epoch+1,lease_expires_at=2000");
			await cancelled.promise;
			expect(await engine.getRunRecord("leased")).toMatchObject({ status: "running" });
			expect(await engine.getRunHistory("leased")).toHaveLength(0);
			await update("lease_expires_at=999");
			await engine.recover();
			expect(await engine.waitForRun("leased", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "delivered",
			});
			expect(attempts).toBe(2);
		} finally {
			await engine.close();
			await db.close();
		}
	},
	15000,
);
