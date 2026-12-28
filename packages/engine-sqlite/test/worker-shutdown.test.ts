import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it, vi } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
const options = { hostTimers: false };
const definitions = { workflows: [{ name: "task", run: async () => null }], activities: {} };

it("stops driving before the first scan when shutdown starts in the same tick", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { ...options, ownsDb: true });
	engine.register(definitions);
	const driving = engine.drive();
	await engine.close();
	expect(await driving).toEqual({ active: false });
});

it("does not publish queued alarms to a closed host", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const started = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	const onWake = vi.fn(async () => {
		started.resolve();
		await release.promise;
	});
	const engine = await SqliteDurableEngine.open(db, { ...options, ownsDb: true, onWake });
	try {
		const drives = [engine.drive(), engine.drive()];
		await started.promise;
		const closing = engine.close();
		release.resolve();
		expect(await Promise.all(drives)).toEqual([{ active: false }, { active: false }]);
		await closing;
		expect(onWake).toHaveBeenCalledOnce();
	} finally {
		release.resolve();
		await engine.close();
	}
});

it("suppresses alarm delivery if the host shuts down during a wake lookup", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const onWake = vi.fn();
	const engine = await SqliteDurableEngine.open(db, { ...options, onWake, ownsDb: true });
	vi.spyOn(engine, "nextWake").mockImplementationOnce(async () => {
		void engine.close();
		return { active: false };
	});
	try {
		expect(await engine.drive()).toEqual({ active: false });
		expect(onWake).not.toHaveBeenCalled();
	} finally {
		await engine.close();
	}
});

it("ignores a background alarm error after shutdown", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const called = Promise.withResolvers<void>();
	const errors = vi.fn();
	const engine = await SqliteDurableEngine.open(db, {
		...options,
		ownsDb: true,
		onError: errors,
		onWake() {
			called.resolve();
			void engine.close();
			throw new Error("retired alarm");
		},
	});
	try {
		engine.register(definitions);
		await called.promise;
	} finally {
		await engine.close();
	}
	expect(errors).not.toHaveBeenCalled();
});

it("stops claiming new work if the only manual driver stops during a read", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { ...options, ownsDb: true });
	const run = vi.fn(async () => null);
	const stop = new AbortController();
	const entered = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	try {
		engine.register({ workflows: [{ name: "task", run }], activities: {} });
		await engine.startRun({ workflow: "task", runId: "a", input: null });
		const get = db.get.bind(db);
		vi.spyOn(db, "get").mockImplementationOnce(async (sql, ...params) => {
			entered.resolve();
			await release.promise;
			return get(sql, ...params);
		});
		const driving = engine.drive({ signal: stop.signal });
		await entered.promise;
		stop.abort(new Error("stop"));
		await expect(driving).rejects.toThrow("stop");
		release.resolve();
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(run).not.toHaveBeenCalled();
		expect(await engine.getRunRecord("a")).toMatchObject({ status: "queued" });
		await engine.drive();
		expect(run).toHaveBeenCalledOnce();
	} finally {
		release.resolve();
		await engine.close();
	}
});

it("returns an unstarted claim if shutdown wins during acquisition", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const worker = await SqliteDurableEngine.open(db, options);
	const run = vi.fn(async () => null);
	const entered = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	try {
		worker.register({ workflows: [{ name: "task", run }], activities: {} });
		await worker.startRun({ runId: "a", workflow: "task", input: null });
		const transaction = db.transaction.bind(db);
		vi.spyOn(db, "transaction").mockImplementationOnce(async (execute) => {
			const result = await transaction(execute);
			entered.resolve();
			await release.promise;
			return result;
		});
		const drive = worker.drive();
		await entered.promise;
		const closing = worker.close();
		release.resolve();
		await Promise.all([drive, closing]);
		expect(run).not.toHaveBeenCalled();
		expect(await db.get("SELECT status,lease_owner FROM tome_engine_runs")).toEqual({
			status: "queued",
			lease_owner: null,
		});
	} finally {
		release.resolve();
		await worker.close();
		await db.close();
	}
});

it.each([null, Object.assign(new Error("closed"), { code: "ERR_INVALID_STATE" }), new Error("database is not open")])(
	"distinguishes storage closure from an unexpected background error (%s)",
	async (error) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const errors: unknown[] = [];
		const worker = await SqliteDurableEngine.open(db, { ...options, onError: (e) => errors.push(e) });
		try {
			worker.register(definitions);
			vi.spyOn(db, "get").mockRejectedValueOnce(error);
			await worker.drive();
			vi.spyOn(db, "transaction").mockRejectedValueOnce(error);
			await worker.close();
			expect(errors).toEqual(error === null ? [null, null] : []);
		} finally {
			await worker.close();
			await db.close();
		}
	},
);

it.each(["scan", "journal"])("does not report a late %s failure on an engine that has shut down", async (stage) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const worker = await SqliteDurableEngine.open(db, { ...options, onError: (e) => errors.push(e) });
	try {
		worker.register(definitions);
		await worker.startRun({ runId: "a", workflow: "task", input: null });
		const stopped = () => {
			void worker.close();
			throw new Error("closed by owner");
		};
		if (stage === "scan") vi.spyOn(db, "get").mockImplementationOnce(stopped);
		else vi.spyOn(db, "all").mockImplementationOnce(stopped);
		await worker.drive();
		await worker.close();
		expect(errors).toEqual([]);
		expect(await db.get("SELECT status,lease_owner FROM tome_engine_runs")).toEqual({
			status: "queued",
			lease_owner: null,
		});
	} finally {
		await worker.close();
		await db.close();
	}
});
