import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { expect, it } from "vitest";

it.each(["create", "update"] as const)(
	"rejects schedule accessors before they can replace a validated %s request",
	async (operation) => {
		const engine = await openNodeSqliteEngine(":memory:", { worker: false, hostTimers: false });
		try {
			const definition = {
				scheduleId: "daily",
				workflow: "report",
				spec: { kind: "interval" as const, everyMs: 1000 },
				input: null,
				paused: true,
			};
			const original = operation === "update" ? await engine.createSchedule(definition) : undefined;
			let reads = 0;
			const accessor = {
				enumerable: true,
				configurable: true,
				get() {
					reads++;
					Object.defineProperty(this, "workflow", { value: " ", enumerable: true, configurable: true });
					return "report";
				},
			};
			const writing =
				operation === "create"
					? engine.createSchedule(Object.defineProperty({ ...definition }, "workflow", accessor))
					: engine.updateSchedule(
							definition.scheduleId,
							Object.defineProperty({ workflow: "report" }, "workflow", accessor),
						);
			await expect.soft(writing).rejects.toThrow(/strict JSON/);
			expect.soft(reads).toBe(0);
			expect(await engine.getSchedule(definition.scheduleId)).toEqual(original);
		} finally {
			await engine.close();
		}
	},
);

it.each(["journal", "signal"] as const)(
	"rejects migration accessors before they can replace a validated %s key",
	async (field) => {
		const engine = await openNodeSqliteEngine(":memory:", { worker: false, hostTimers: false });
		try {
			engine.register({
				workflows: [1, 2].map((version) => ({ name: "review", version, run: async () => null })),
				activities: {},
			});
			await engine.startRun({ runId: "pending", workflow: "review", version: 1, input: { done: false } });
			let reads = 0;
			const result =
				field === "journal"
					? {
							input: { done: true },
							journal: [
								{
									get stepKey() {
										reads++;
										Object.defineProperty(this, "stepKey", {
											value: "",
											enumerable: true,
											configurable: true,
										});
										return "step:check";
									},
									kind: "step" as const,
									status: "ok" as const,
									value: true,
								},
							],
						}
					: {
							input: { done: true },
							signals: [
								{
									get signal() {
										reads++;
										Object.defineProperty(this, "signal", {
											value: "",
											enumerable: true,
											configurable: true,
										});
										return "review";
									},
									key: "now",
									payload: null,
								},
							],
						};
			await expect
				.soft(engine.migrateRun("pending", { toVersion: 2, migrate: () => result }))
				.rejects.toThrow(/strict JSON/);
			expect.soft(reads).toBe(0);
			expect(await engine.getRunRecord("pending")).toMatchObject({ version: 1, input: { done: false } });
			expect(await engine.getRunHistory("pending")).toEqual([]);
		} finally {
			await engine.close();
		}
	},
);

it("observes rejected async migration results and leaves the run unchanged", async () => {
	const engine = await openNodeSqliteEngine(":memory:", { worker: false, hostTimers: false });
	try {
		engine.register({
			workflows: [1, 2].map((version) => ({ name: "review", version, run: async () => null })),
			activities: {},
		});
		await engine.startRun({ runId: "pending", workflow: "review", version: 1, input: null });
		const pending = Promise.withResolvers<never>();
		const result = Object.assign(pending.promise, { input: true });
		await expect(engine.migrateRun("pending", { toVersion: 2, migrate: () => result })).rejects.toThrow(
			"synchronously",
		);
		pending.reject(new Error("late migration failure"));
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(await engine.getRunRecord("pending")).toMatchObject({ version: 1, input: null });
	} finally {
		await engine.close();
	}
});
