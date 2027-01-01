import { once } from "node:events";
import { fork } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { expect, it, vi, onTestFinished } from "vitest";
import { openNodeJsonlDatabase } from "@tome/kit/sqlite/jsonl/node";
import { openObservedSqliteDatabase, type SqliteDatabase } from "@tome/kit/sqlite";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { type JobContext, openJobs } from "@tome/kit/jobs";
import { parseJson, stringifyJson } from "@tome/kit/json";

const spec = {
	name: "render",
	version: 1,
	request: Type.String(),
	progress: Type.Integer({ minimum: 0, maximum: 100 }),
	input: Type.String(),
	result: Type.String({ minLength: 1 }),
};

async function setup() {
	const folder = await mkdtemp(join(tmpdir(), "job-test-"));
	const path = join(folder, "work.db");
	const db = await openNodeSqliteDatabase(path);
	const other = await openNodeSqliteDatabase(path);
	onTestFinished(async () => {
		await db.close();
		await other.close();
		await rm(folder, { recursive: true, force: true });
	});
	await db.exec("CREATE TABLE saved(id TEXT PRIMARY KEY,content TEXT)");
	return { path, db, other };
}

const upgraded = {
	...spec,
	version: 2,
	request: Type.Object({ name: Type.String() }),
	progress: Type.String(),
	input: Type.Object({ page: Type.Integer() }),
	result: Type.Object({ text: Type.String() }),
};

it("uses the contract supplied at open even if the caller reuses its definition", async () => {
	const { db } = await setup();
	const request = Type.Refine(Type.String({ minLength: 3 }), (text) => text !== "reserved");
	const definition = { ...spec, request: Type.Object({ label: request }) };
	const queue = await openJobs(db, definition, { scope: "pages" });
	Object.assign(request, { minLength: 1 });
	await expect(queue.submit("short", { label: "x" })).rejects.toThrow();
	await expect(queue.submit("blocked", { label: "reserved" })).rejects.toThrow();
	await queue.submit("valid", { label: "draft" });
	expect(await queue.list()).toMatchObject([{ id: "valid", request: { label: "draft" } }]);
});

it("pins both job versions and the field converters before the migration starts", async () => {
	const { db } = await setup();
	const previous = { ...spec };
	const current = { ...spec, version: 2 };
	const old = await openJobs(db, previous, { scope: "pages" });
	const pages = Array.from({ length: 128 }, (_, index) => `page-${String(index).padStart(3, "0")}`);
	await db.transaction(async (tx) => {
		for (const id of pages) await old.submitIn(tx, id, id);
	});
	const queue = await openJobs(db, current, { scope: "pages" });
	await expect(
		queue.upgradeFrom(previous, {
			request(text) {
				if (text === pages.at(-1)) throw new Error("last page");
				return text.toUpperCase();
			},
		}),
	).rejects.toThrow("last page");
	expect(await old.versions()).toEqual([{ version: 1, status: "queued", count: pages.length }]);
	const convert = {
		request(text: string) {
			current.version = 3;
			convert.request = () => "replaced";
			return text.toUpperCase();
		},
	};
	const changing = queue.upgradeFrom(previous, convert);
	previous.request = Type.String({ minLength: 10 });
	expect(await changing).toBe(pages.length);
	expect(await queue.versions()).toEqual([{ version: 2, status: "queued", count: pages.length }]);
	expect((await queue.list(pages.length)).map(({ request }) => request).sort()).toEqual(
		pages.map((id) => id.toUpperCase()),
	);
});

it("converts one job version with its saved results, progress and ordered input exactly once", async () => {
	const { db, other } = await setup();
	const from = await openJobs(db, spec, { scope: "reports" });
	const isolated = await openJobs(db, spec, { scope: "other" });
	await isolated.submit("draft", "untouched");
	await from.submit("old", "paper");
	await from.runNext(async (job) => {
		await job.report(100);
		return "printed";
	});
	await from.submit("draft", "contract");
	await from.send("draft", "3");
	await from.send("draft", "8");
	const next = await openJobs(other, upgraded, { scope: "reports" });
	expect(
		await next.runNext(async () => {
			throw new Error("missing adapter");
		}),
	).toBe(false);
	expect(await next.versions()).toEqual([
		{ version: 1, status: "completed", count: 1 },
		{ version: 1, status: "queued", count: 1 },
	]);
	await expect(
		next.upgradeFrom(spec, {
			request: (name) => ({ name }),
			progress: String,
			result: (text) => ({ text }),
			input: () => ({ page: 0.5 }),
		}),
	).rejects.toThrow();
	await db.exec(
		"CREATE TRIGGER stop_input BEFORE UPDATE ON tome_spine_job_input WHEN OLD.body='\"8\"' BEGIN SELECT RAISE(IGNORE); END;",
	);
	await expect(
		next.upgradeFrom(spec, {
			request: (name) => ({ name }),
			progress: String,
			result: (text) => ({ text }),
			input: (value) => ({ page: Number(value) }),
		}),
	).rejects.toThrow(/input/);
	await db.exec("DROP TRIGGER stop_input");
	expect(await next.list()).toEqual([]);
	expect(await from.list()).toHaveLength(2);
	const count = await next.upgradeFrom(spec, {
		request: (name) => ({ name }),
		input: (value) => ({ page: Number(value) }),
		result: (text) => ({ text }),
		progress: (percent) => `${percent}%`,
	});
	expect(count).toBe(2);
	expect(await next.upgradeFrom(spec)).toBe(0);
	expect(await from.list()).toEqual([]);
	expect(await next.get("old")).toMatchObject({
		status: "completed",
		progress: "100%",
		result: { text: "printed" },
		attempt: 1,
	});
	expect(await next.submit("old", { name: "paper" })).toBe(false);
	await expect(from.send("draft", "1")).rejects.toThrow(/not accepting/);
	expect(await isolated.get("draft")).toMatchObject({ request: "untouched" });
	expect(
		await next.runNext(async (job) => {
			expect(job.request.name).toBe("contract");
			expect(await job.receive()).toEqual({ page: 3 });
			expect(await job.receive()).toEqual({ page: 8 });
			return { text: "done" };
		}),
	).toBe(true);
	expect(await next.versions()).toEqual([{ version: 2, status: "completed", count: 2 }]);
});

it("reads older job data unchanged and rejects incomplete writes or missing results during migration", async () => {
	const { db, path } = await setup();
	const old = await openJobs(db, spec, { scope: "records" });
	await old.submit("old", "preserved");
	await old.runNext(async () => "done");
	await db.exec("DROP TABLE tome_job_contracts");
	const read = await openNodeSqliteDatabase(path, { readOnly: true });
	onTestFinished(() => read.close());
	const history = await openJobs(read, spec, { scope: "records" });
	expect(await history.get("old")).toMatchObject({ status: "completed", result: "done" });
	const current = await openJobs(db, { ...spec, version: 2 }, { scope: "records" });
	await db.exec("CREATE TRIGGER omit_contract BEFORE INSERT ON tome_job_contracts BEGIN SELECT RAISE(IGNORE); END;");
	await expect(current.upgradeFrom(spec)).rejects.toThrow(/save job schema/);
	await db.exec("DROP TRIGGER omit_contract; UPDATE tome_spine_jobs SET output=NULL WHERE scope='records'");
	await expect(current.upgradeFrom(spec)).rejects.toThrow(/Missing job result/);
	expect(await current.versions()).toEqual([{ version: 1, status: "completed", count: 1 }]);
});

it("protects queue schemas, live leases and unsent input during an upgrade", async () => {
	const { db, other } = await setup();
	const old = await openJobs(db, spec, { scope: "held" });
	await old.submit("draft", "content");
	await old.send("draft", "continue");
	const current = await openJobs(other, { ...spec, version: 2 }, { scope: "held" });
	await expect(openJobs(db, { ...spec, result: Type.Null() }, { scope: "held" })).rejects.toThrow(/schema/i);
	await expect(current.upgradeFrom({ ...spec, name: "wrong" })).rejects.toThrow(/version/i);
	await expect(current.upgradeFrom({ ...spec, version: 2 })).rejects.toThrow(/version/i);
	await expect(current.upgradeFrom({ ...spec, input: Type.Number() })).rejects.toThrow(/schema/i);
	await old.runNext(async (job) => {
		await expect(current.upgradeFrom(spec)).rejects.toThrow(/running/);
		return job.receive();
	});
	await db.exec(
		"CREATE TRIGGER skip_change BEFORE UPDATE OF version ON tome_spine_jobs BEGIN SELECT RAISE(IGNORE); END;",
	);
	await expect(current.upgradeFrom(spec)).rejects.toThrow();
	expect(await old.get("draft")).toMatchObject({ status: "completed", result: "continue" });
	await db.exec("DROP TRIGGER skip_change");
	expect(await current.upgradeFrom(spec)).toBe(1);
});

it("reuses the receiver action key across interruption, migration and retry while limiting automatic attempts", async () => {
	const { db, other } = await setup();
	const effects = new Set<string>();
	const keys: string[] = [];
	const run = async (worker: Awaited<ReturnType<typeof openJobs<typeof spec>>>) => {
		const stop = new AbortController();
		await expect(
			worker.runNext(
				async (job) => {
					const key = await job.operationKey("upload");
					expect(key).toMatch(/^[a-f0-9]{64}$/);
					expect(await job.operationKey("second")).not.toBe(key);
					await expect(job.operationKey("")).rejects.toThrow();
					keys.push(key);
					effects.add(key);
					await job.report(job.attempt * 10);
					stop.abort(new Error("offline"));
					return "reply lost";
				},
				undefined,
				stop.signal,
			),
		).rejects.toThrow("offline");
	};
	const original = await openJobs(db, spec, { scope: "a" });
	await original.submit("one", "first");
	await run(original);
	const current = await openJobs(other, { ...spec, version: 2 }, { scope: "a", onInterrupt: { maxAttempts: 2 } });
	await current.upgradeFrom(spec);
	expect(await current.get("one")).toMatchObject({ status: "interrupted", progress: 10 });
	await run(current);
	expect(await current.runNext(async () => "unexpected")).toBe(false);
	expect(await current.get("one")).toMatchObject({ status: "interrupted", attempt: 2, progress: 20 });
	expect(keys).toHaveLength(2);
	expect(effects.size).toBe(1);
	const another = await openJobs(other, spec, { scope: "b", onInterrupt: "cancel" });
	await another.submit("one", "first");
	await another.send("one", "message");
	await run(another);
	await another.recover();
	expect(await another.get("one")).toMatchObject({ status: "cancelled" });
	expect(await another.retry("one")).toBe(false);
	expect(await db.get("SELECT seq FROM tome_spine_job_input WHERE scope='b'")).toBeUndefined();
	expect(effects.size).toBe(2);
	await expect(openJobs(db, spec, { scope: "a", onInterrupt: { maxAttempts: 0 } })).rejects.toThrow();
});

async function holdWriter(db: SqliteDatabase) {
	const hold = Promise.withResolvers<void>();
	const acquired = Promise.withResolvers<void>();
	const lock = db.transaction(async () => {
		acquired.resolve();
		await hold.promise;
	});
	await acquired.promise;
	return () => {
		hold.resolve();
		return lock;
	};
}

it("reads saved jobs without a write connection and refuses to claim them", async () => {
	const { db, path } = await setup();
	const writer = await openObservedSqliteDatabase(db);
	const queue = await openJobs(writer, spec, { scope: "view" });
	await queue.submit("queued", "read me");
	const reader = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path, { readOnly: true }));
	onTestFinished(() => reader.close());
	const saved = await openJobs(reader, spec, { scope: "view" });
	await expect(openJobs(reader, { ...spec, input: Type.Boolean() }, { scope: "view" })).rejects.toThrow(/schema/);
	await expect(saved.upgradeFrom(spec)).rejects.toThrow(/read-only/);
	expect(await saved.get("queued")).toEqual(await queue.get("queued"));
	expect(await saved.list()).toEqual(await queue.list());
	await expect(writer.transaction((tx) => saved.submitIn(tx, "another", "unexpected"))).rejects.toThrow(/read.only/i);
	expect(await queue.get("another")).toBeUndefined();
	const run = vi.fn(async () => "unexpected");
	await expect(saved.runNext(run)).rejects.toThrow(/read.?only/i);
	expect(run).not.toHaveBeenCalled();
});

it("preserves deeply nested JSON requests and results", async () => {
	const { db } = await setup();
	const shape = Type.Unknown();
	const queue = await openJobs(db, { ...spec, request: shape, result: shape }, { scope: "nested" });
	const json = `${"[".repeat(12_000)}1${"]".repeat(12_000)}`;
	await queue.submit("echo", parseJson(json));
	await queue.runNext(async ({ request }) => request);
	const saved = await queue.get("echo");
	if (saved?.status !== "completed") throw new Error("Missing completed job");
	expect(stringifyJson(saved.result)).toBe(json);
});

it("saves the intent and result with app data and consumes queued input in order across two workers", async () => {
	const { db, other } = await setup();
	const queue = await openJobs(db, spec, { scope: "a", pollMs: 10 });
	const peer = await openJobs(other, spec, { scope: "a", pollMs: 10 });
	await expect(
		db.transaction(async (tx) => {
			await queue.submitIn(tx, "item", "title");
			throw new Error("abort");
		}),
	).rejects.toThrow("abort");
	expect(await peer.get("item")).toBeUndefined();
	expect(await queue.submit("item", "title")).toBe(true);
	expect(await peer.submit("item", "title")).toBe(false);
	await expect(peer.submit("item", "other")).rejects.toThrow(/different/i);
	await queue.submit("next", "title2");
	const run = vi.fn(async () => "duplicate");
	const running = queue.runNext(
		async ({ id, request, receive, report, signal }) => {
			expect(id).toBe("item");
			expect(signal.aborted).toBe(false);
			await report(20);
			const a = await receive(),
				b = await receive();
			return request + a + b;
		},
		async (tx, job) => {
			await tx.run("INSERT INTO saved VALUES (?,?)", job.id, job.result);
		},
	);
	await expect.poll(() => peer.get("item")).toMatchObject({ status: "running", progress: 20, attempt: 1 });
	expect(await peer.runNext(run)).toBe(false);
	expect(run).not.toHaveBeenCalled();
	await peer.send("item", "1");
	await peer.send("item", "2");
	expect(await running).toBe(true);
	expect(await peer.get("item")).toMatchObject({ status: "completed", result: "title12" });
	expect((await peer.list()).map((j) => j.status).sort()).toEqual(["completed", "queued"]);
	expect(await db.get("SELECT * FROM saved")).toEqual({ id: "item", content: "title12" });
	await expect(queue.send("item", "late")).rejects.toThrow();
	expect(await queue.cancel("next")).toBe(true);
	expect(await peer.cancel("next")).toBe(false);
	expect(await peer.runNext(run)).toBe(false);
	const isolated = await openJobs(other, spec, { scope: "different" });
	expect(await isolated.get("item")).toBeUndefined();
});
it("rolls back a failing finish transaction and prevents late commits on cancellation", async () => {
	const { db, other } = await setup();
	const q = await openJobs(db, spec, { scope: "a", pollMs: 10 });
	const remote = await openJobs(other, spec, { scope: "a", pollMs: 10 });
	await q.submit("one", "first");
	await expect(
		q.runNext(
			async () => "done",
			async (tx) => {
				await tx.run("INSERT INTO saved VALUES ('one','partial')");
				throw new Error("failed result");
			},
		),
	).rejects.toThrow("failed result");
	expect(await db.all("SELECT * FROM saved")).toEqual([]);
	expect((await remote.get("one"))?.status).toBe("failed");
	expect(await remote.retry("one")).toBe(true);
	const aborting = q.runNext(async (ctx) => {
		await ctx.report(10);
		await ctx.receive();
		return "never";
	});
	await expect.poll(() => remote.get("one")).toMatchObject({ status: "running", attempt: 2, progress: 10 });
	expect(await remote.cancel("one")).toBe(true);
	await aborting;
	expect((await q.get("one"))?.status).toBe("cancelled");
	expect(await q.retry("one")).toBe(false);
});

it.each(["serve", "runNext"])("leaves an unclaimed job queued if %s stops while waiting for SQLite", async (mode) => {
	const { db } = await setup();
	const queue = await openJobs(db, spec, { scope: "batch" });
	await queue.submit("chapter", "draft");
	const release = await holdWriter(db);
	const stop = new AbortController();
	const run = vi.fn(async () => "unexpected");
	const reason = new Error("worker stopped");
	const task =
		mode === "serve"
			? queue.serve({ signal: stop.signal, run, onError: vi.fn() })
			: queue.runNext(run, undefined, stop.signal);
	stop.abort(reason);
	await release();
	if (mode === "serve") await task;
	else await expect(task).rejects.toBe(reason);
	expect(run).not.toHaveBeenCalled();
	expect(await queue.get("chapter")).toMatchObject({ status: "queued", attempt: 0 });
	await queue.runNext(async () => "done");
	expect(await queue.get("chapter")).toMatchObject({ status: "completed", attempt: 1 });
});

it("keeps committed progress and queued input when a worker stops behind a SQLite writer", async () => {
	const { db, other } = await setup();
	const queue = await openJobs(db, spec, { scope: "edit" });
	await queue.submit("note", "draft");
	await queue.send("note", "first");
	await queue.send("note", "second");
	const stop = new AbortController();
	const reason = new Error("worker stopped");
	const run = queue.runNext(
		async ({ receive, report }) => {
			await report(10);
			const release = await holdWriter(db);
			const pending = Promise.all([report(75), receive()]);
			stop.abort(reason);
			await release();
			return (await pending)[1];
		},
		undefined,
		stop.signal,
	);
	await expect(run).rejects.toBe(reason);
	await db.close();
	const replacement = await openJobs(other, spec, { scope: "edit" });
	expect(await replacement.get("note")).toMatchObject({ status: "interrupted", progress: 10 });
	expect(await replacement.retry("note")).toBe(true);
	await replacement.runNext(async ({ receive }) => receive());
	expect(await replacement.get("note")).toMatchObject({ status: "completed", result: "first", attempt: 2 });
});

it("skips a finish callback still waiting for SQLite at shutdown", async () => {
	const { db } = await setup();
	const queue = await openJobs(db, spec, { scope: "publish" });
	await queue.submit("chapter", "draft");
	const stop = new AbortController();
	const reason = new Error("worker stopped");
	const waiting = Promise.withResolvers<() => Promise<void>>();
	const finish = vi.fn(async () => {});
	const task = queue.runNext(
		async () => {
			waiting.resolve(await holdWriter(db));
			return "ready";
		},
		finish,
		stop.signal,
	);
	const release = await waiting.promise;
	await new Promise<void>((resolve) => setImmediate(resolve));
	stop.abort(reason);
	await release();
	await expect(task).rejects.toBe(reason);
	expect(finish).not.toHaveBeenCalled();
	expect(await queue.get("chapter")).toMatchObject({ status: "interrupted" });
});

it.each([false, true])(
	"keeps a single action identity across process death (automatic retry %s)",
	async (automatic) => {
		const { db, path } = await setup();
		const queue = await openJobs(db, spec, {
			scope: "a",
			now: () => 1000000,
			...(automatic && { onInterrupt: { maxAttempts: 2 } }),
		});
		await queue.submit("one", "first");
		const child = fork(new URL("./fixtures/interrupted-job.mjs", import.meta.url), [path], { execArgv: [] });
		const exited = once(child, "exit");
		try {
			const [saved] = await Promise.race([
				once(child, "message"),
				exited.then(() => {
					throw new Error("Worker exited early");
				}),
			]);
			child.kill("SIGKILL");
			await exited;
			if (typeof saved !== "string") throw new Error("Missing first action key");
			const delivered = new Map([[saved, "second"]]);
			const run = vi.fn(async (job: JobContext<typeof spec>) => {
				const key = await job.operationKey("save");
				if (!delivered.has(key)) delivered.set(key, "duplicate");
				return delivered.get(key) ?? "missing";
			});
			if (!automatic) {
				expect(await queue.runNext(run)).toBe(false);
				expect(run).not.toHaveBeenCalled();
				expect(await queue.get("one")).toMatchObject({ status: "interrupted", progress: 50 });
				expect(await queue.retry("one")).toBe(true);
			}
			await queue.runNext(run);
			expect(delivered.size).toBe(1);
			expect(run).toHaveBeenCalledOnce();
			expect(await queue.get("one")).toMatchObject({ status: "completed", attempt: 2, result: "second" });
		} finally {
			if (child.exitCode === null && child.signalCode === null) child.kill();
			await exited;
		}
	},
);

it("fences a late completion even when another worker has already retried the same ID", async () => {
	const { db, other } = await setup();
	let now = 1;
	const options = { scope: "work", now: () => now };
	const first = await openJobs(db, spec, options);
	const second = await openJobs(other, spec, options);
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<string>();
	await first.submit("one", "input");
	const saveOld = vi.fn();
	const old = first.runNext(async () => {
		started.resolve();
		return finish.promise;
	}, saveOld);
	await started.promise;
	now = 50001;
	expect(await second.recover()).toBe(1);
	expect(await second.retry("one")).toBe(true);
	await second.runNext(async () => "current");
	finish.resolve("old");
	await old;
	expect(saveOld).not.toHaveBeenCalled();
	expect(await first.get("one")).toMatchObject({ result: "current", attempt: 2 });
});
it("rejects invalid requests before writing, retains interruption details and rolls back invalid output", async () => {
	const { db } = await setup();
	for (const options of [
		{ scope: "" },
		{ scope: "s", pollMs: 0 },
		{ scope: "s", leaseMs: 1 },
		{ scope: "s", concurrency: 0 },
	]) {
		await expect(openJobs(db, spec, options)).rejects.toThrow();
	}
	const jobs = await openJobs(db, spec, { scope: "s", leaseMs: 1000 });
	await expect(jobs.submit("", "")).rejects.toThrow();
	await expect(jobs.list(0)).rejects.toThrow();
	await jobs.submit("a", "req");
	await expect(jobs.runNext(async () => "")).rejects.toThrow();
	expect((await jobs.get("a"))?.status).toBe("failed");
	await jobs.retry("a");
	const stop = new AbortController();
	await expect(
		jobs.runNext(
			async (ctx) => {
				await ctx.report(50);
				stop.abort(new Error("closing"));
				return ctx.receive();
			},
			undefined,
			stop.signal,
		),
	).rejects.toThrow("closing");
	expect(await jobs.get("a")).toMatchObject({ progress: 50, status: "interrupted" });
	expect(await jobs.cancel("a")).toBe(true);
});
it("renews the lease while a worker is waiting for input and observes remote cancellation", async () => {
	const { db, other } = await setup();
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const options = { scope: "work", leaseMs: 90, pollMs: 5000 };
	const first = await openJobs(db, spec, options);
	const second = await openJobs(other, spec, options);
	await first.submit("one", "input");
	const started = Promise.withResolvers<void>();
	const pending = first.runNext(async (ctx) => {
		started.resolve();
		return ctx.receive();
	});
	await started.promise;
	await vi.advanceTimersByTimeAsync(190);
	expect(await second.recover()).toBe(0);
	expect(await second.cancel("one")).toBe(true);
	await vi.advanceTimersByTimeAsync(40);
	await pending;
	expect(await first.get("one")).toMatchObject({ status: "cancelled" });
});

it("reports a failed lease renewal and keeps the action interrupted for review", async () => {
	const { db } = await setup();
	const queue = await openJobs(db, spec, { scope: "work", leaseMs: 90, pollMs: 5000 });
	await queue.submit("pending", "payload");
	await db.exec(`CREATE TRIGGER renewal BEFORE UPDATE OF expires ON tome_spine_jobs
 WHEN OLD.status='running' AND NEW.status='running' BEGIN SELECT RAISE(ABORT,'lease unavailable'); END;`);
	const task = queue.runNext(async (job) => job.receive());
	await expect(task).rejects.toThrow("lease unavailable");
	expect((await queue.get("pending"))?.status).toBe("interrupted");
	expect(await queue.runNext(async () => "should not replay")).toBe(false);
});

it("cannot reach a different job through an ill-formed identifier", async () => {
	const { db } = await setup();
	const queue = await openJobs(db, spec, { scope: "work" });
	await queue.submit("\ufffd", "valid");
	for (const key of ["\ud800", "a\0", "", "x".repeat(513)]) {
		await expect(queue.get(key)).rejects.toThrow(TypeError);
		await expect(queue.cancel(key)).rejects.toThrow(TypeError);
		await expect(queue.retry(key)).rejects.toThrow(TypeError);
		await expect(queue.send(key, "value")).rejects.toThrow(TypeError);
	}
	expect((await queue.get("\ufffd"))?.status).toBe("queued");
});

it("processes a shared queue up to its limit, keeps accepting new work and drains on shutdown", async () => {
	const { db, other } = await setup();
	const options = { scope: "batch", concurrency: 2, pollMs: 5 };
	const queue = await openJobs(db, spec, options);
	const submits = await openJobs(other, spec, options);
	const controller = new AbortController();
	const failures: string[] = [];
	const started: string[] = [];
	const finished: string[] = [];
	const run = queue.serve({
		signal: controller.signal,
		run: async ({ id, receive }) => {
			started.push(id);
			if (id === "bad") throw Error("invalid source");
			return receive();
		},
		async finish(sql, { id, result }) {
			await sql.run("INSERT INTO saved VALUES (?,?)", id, result);
			finished.push(id);
		},
		onError: (error, id) => {
			failures.push(id);
			expect(error).toMatchObject({ message: "invalid source" });
		},
	});
	try {
		for (const id of ["stays", "one", "bad", "two"]) await submits.submit(id, id);
		await expect.poll(() => started).toEqual(["stays", "one"]);
		expect((await submits.get("bad"))?.status).toBe("queued");
		await submits.send("one", "one done");
		await submits.send("two", "two done");
		await expect.poll(() => finished).toEqual(["one", "two"]);
		expect(failures).toEqual(["bad"]);
		expect((await submits.get("bad"))?.status).toBe("failed");
	} finally {
		controller.abort();
		await run;
	}
	expect((await submits.get("stays"))?.status).toBe("interrupted");
	expect(await db.all("SELECT * FROM saved ORDER BY id")).toEqual([
		{ id: "one", content: "one done" },
		{ id: "two", content: "two done" },
	]);
});

it("exits an idle queue promptly and reports a failing error handler to the caller", async () => {
	const { db } = await setup();
	const queue = await openJobs(db, spec, { scope: "batch", pollMs: 60000 });
	const controller = new AbortController();
	const options = {
		signal: controller.signal,
		run: async () => {
			throw Error("bad task");
		},
		onError() {
			throw Error("stopping");
		},
	};
	const run = queue.serve(options);
	await new Promise((resolve) => setTimeout(resolve, 25));
	controller.abort();
	await run;
	await queue.submit("test", "failure");
	await expect(queue.serve({ ...options, signal: AbortSignal.timeout(1000) })).rejects.toThrow("stopping");
	expect((await queue.get("test"))?.status).toBe("failed");
});

it("refuses progress and final writes from a worker whose lease expired while it was computing", async () => {
	const { db, other } = await setup();
	let now = 1;
	const options = { scope: "renders", now: () => now };
	const worker = await openJobs(db, spec, options);
	const owner = await openJobs(other, spec, options);
	await owner.submit("chart", "summary");
	const save = vi.fn();
	await worker.runNext(async ({ report, signal }) => {
		await report(20);
		now += 60_000;
		await expect(report(90)).rejects.toMatchObject({ name: "AbortError" });
		expect(signal.aborted).toBe(true);
		return "too late";
	}, save);
	await owner.recover();
	expect(save).not.toHaveBeenCalled();
	expect(await owner.get("chart")).toMatchObject({ status: "interrupted", progress: 20 });
});

it("keeps queue versions isolated and refuses a completed row that lost its output", async () => {
	const { db } = await setup();
	const original = await openJobs(db, spec, { scope: "local" });
	const updated = await openJobs(db, { ...spec, version: 2 }, { scope: "local" });
	await original.submit("one", "message");
	await expect(updated.submit("one", "message")).rejects.toThrow(/different request or version/);
	await db.exec(
		"CREATE TRIGGER pause BEFORE UPDATE OF status ON tome_spine_jobs WHEN NEW.status='running' BEGIN SELECT RAISE(IGNORE); END;",
	);
	const run = vi.fn(async () => "done");
	expect(await original.runNext(run)).toBe(false);
	expect(run).not.toHaveBeenCalled();
	expect(await original.get("one")).toMatchObject({ status: "queued" });
	await db.exec("DROP TRIGGER pause");
	await original.runNext(run);
	await db.exec("UPDATE tome_spine_jobs SET output=NULL WHERE id='one'");
	await expect(original.get("one")).rejects.toThrow("Missing job result");
});

it("captures the submitted request before waiting for the database", async () => {
	const { db } = await setup();
	const queue = await openJobs(
		db,
		{ ...spec, request: Type.Object({ files: Type.Array(Type.String()) }) },
		{ scope: "build" },
	);
	const request = { files: ["draft.ts"] };
	const pending = queue.submit("edit", request);
	request.files[0] = "another.ts";
	expect(await pending).toBe(true);
	expect((await queue.get("edit"))?.request).toEqual({ files: ["draft.ts"] });
	expect(await queue.submit("edit", { files: ["draft.ts"] })).toBe(false);
});

it("leaves unreadable input in order for repair and distinguishes a null message from a lost lease", async () => {
	const { db } = await setup();
	const queue = await openJobs(db, { ...spec, input: Type.Union([Type.String(), Type.Null()]) }, { scope: "review" });
	await queue.submit("post", "draft");
	await queue.send("post", "first");
	await queue.send("post", null);
	await db.exec("UPDATE tome_spine_job_input SET body='42' WHERE seq=1");
	await expect(queue.runNext(async (job) => String(await job.receive()))).rejects.toThrow();
	expect((await queue.get("post"))?.status).toBe("failed");
	expect(await db.runCounted("UPDATE tome_spine_job_input SET body=? WHERE seq=1", JSON.stringify("repaired"))).toBe(
		1,
	);
	await queue.retry("post");
	await queue.runNext(async (job) => {
		expect(await job.receive()).toBe("repaired");
		expect(await job.receive()).toBeNull();
		return "done";
	});
	expect((await queue.get("post"))?.status).toBe("completed");
});

it("does not acknowledge a suppressed mailbox write or consume a retained input twice", async () => {
	const { db } = await setup();
	const q = await openJobs(db, spec, { scope: "mail" });
	await q.submit("sample", "text");
	await db.exec("CREATE TRIGGER skip_send BEFORE INSERT ON tome_spine_job_input BEGIN SELECT RAISE(IGNORE); END;");
	await expect(q.send("sample", "first")).rejects.toThrow(/input/);
	await db.exec("DROP TRIGGER skip_send");
	await q.send("sample", "second");
	await db.exec("CREATE TRIGGER skip_consume BEFORE DELETE ON tome_spine_job_input BEGIN SELECT RAISE(IGNORE); END;");
	await expect(q.runNext((job) => job.receive())).rejects.toThrow(/input/);
	expect(await q.get("sample")).toMatchObject({ status: "failed" });
	await db.exec("DROP TRIGGER skip_consume");
	await q.retry("sample");
	await q.runNext((job) => job.receive());
	expect(await q.get("sample")).toMatchObject({ status: "completed", result: "second" });
});

it("gives one expiry sweep one timestamp and clears mail only for cancelled jobs", async () => {
	const { db } = await setup();
	let tick = 0;
	const q = await openJobs(db, spec, { scope: "batch", onInterrupt: "cancel", now: () => ++tick });
	const other = await openJobs(db, spec, { scope: "other" });
	for (const id of ["x", "y", "held", "next"]) {
		await q.submit(id, id);
		await q.send(id, "go");
	}
	await other.submit("x", "x");
	await other.send("x", "go");
	await db.exec(`UPDATE tome_spine_jobs SET status='running', expires=0,owner='offline' WHERE scope='batch' AND id<>'next';
CREATE TRIGGER hold_cancel BEFORE UPDATE ON tome_spine_jobs
 WHEN NEW.id='held' AND NEW.status='cancelled' BEGIN SELECT RAISE(IGNORE); END;`);
	expect(await q.recover()).toBe(3);
	expect(await db.all("SELECT scope,id FROM tome_spine_job_input ORDER BY scope,id")).toMatchObject([
		{ scope: "batch", id: "held" },
		{ scope: "batch", id: "next" },
		{ scope: "other", id: "x" },
	]);
	expect(
		await db.get("SELECT COUNT(*) n,COUNT(DISTINCT updated) stamps FROM tome_spine_jobs WHERE status='cancelled'"),
	).toMatchObject({ n: 2, stamps: 1 });
	expect(await q.get("held")).toMatchObject({ status: "interrupted" });
	await db.exec("DROP TRIGGER hold_cancel");
	await q.recover();
	expect(await q.get("held")).toMatchObject({ status: "cancelled" });
	expect(await db.get("SELECT count(*) n FROM tome_spine_job_input")).toMatchObject({ n: 2 });
});

it("retains cancellation control over a retry that outlives an earlier attempt", async () => {
	const { db } = await setup();
	let clock = 0;
	const q = await openJobs(db, spec, { scope: "retry", now: () => clock, leaseMs: 60000 });
	await q.submit("item", "first");
	const first = Promise.withResolvers<string>(),
		started = Promise.withResolvers<void>(),
		again = Promise.withResolvers<AbortSignal>();
	const old = q.runNext(async () => {
		started.resolve();
		return first.promise;
	});
	await started.promise;
	clock = 60001;
	await q.recover();
	await q.retry("item");
	const wait = Promise.withResolvers<string>();
	const active = q.runNext(async (job) => {
		again.resolve(job.signal);
		return wait.promise;
	});
	const running = await again.promise;
	try {
		first.resolve("old result");
		await old;
		await q.cancel("item");
		expect(running.aborted).toBe(true);
	} finally {
		wait.resolve("discarded");
		await active;
	}
	expect(await q.get("item")).toMatchObject({ attempt: 2, status: "cancelled" });
});

it("propagates an error scheduling idle polling", async () => {
	const { db } = await setup();
	const q = await openJobs(db, spec, { scope: "timer" });
	const signal = AbortSignal.timeout(1000);
	const error = new Error("timers disabled");
	const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(() => {
		throw error;
	});
	try {
		await expect(q.serve({ signal, run: async () => "done", onError: vi.fn() })).rejects.toBe(error);
	} finally {
		spy.mockRestore();
	}
});

it.each(["accepted", "rejected"])("keeps the original abort when an outstanding renewal is %s", async (renewal) => {
	const { db } = await setup();
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const q = await openJobs(db, spec, { scope: "delayed", leaseMs: 90, now: () => 0 });
	if (renewal === "rejected")
		await db.exec(
			"CREATE TRIGGER late BEFORE UPDATE OF expires ON tome_spine_jobs WHEN OLD.status='running' AND NEW.status='running' BEGIN SELECT RAISE(ABORT,'late renewal'); END;",
		);
	await q.submit("entry", "first");
	const stop = new AbortController(),
		cause = new Error("worker cancelled");
	const run = Promise.withResolvers<string>(),
		started = Promise.withResolvers<void>();
	const work = q.runNext(
		async () => {
			started.resolve();
			return run.promise;
		},
		undefined,
		stop.signal,
	);
	await started.promise;
	const release = await holdWriter(db);
	const result = expect(work).rejects.toBe(cause);
	try {
		await vi.advanceTimersByTimeAsync(31);
		stop.abort(cause);
		run.resolve("too late");
	} finally {
		await release();
	}
	await result;
	expect(await q.get("entry")).toMatchObject({ status: "interrupted" });
	expect(vi.getTimerCount()).toBe(0);
});

it("keeps a pending job, its input and its completion across JSONL restarts", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-job-journal-"));
	onTestFinished(() => rm(directory, { recursive: true, force: true }));
	const open = async () => {
		const db = await openNodeJsonlDatabase(join(directory, "work.jsonl"));
		onTestFinished(() => db.close());
		return { db, queue: await openJobs(db, spec, { scope: "jobs" }) };
	};
	const writer = await open();
	await writer.queue.submit("render", "draft");
	await writer.queue.send("render", " ready");
	await writer.db.close();
	const worker = await open();
	expect(await worker.queue.runNext(async ({ request, receive }) => request + (await receive()))).toBe(true);
	await worker.db.close();
	const reader = await open();
	expect(await reader.queue.get("render")).toMatchObject({ status: "completed", result: "draft ready" });
	expect(await reader.queue.submit("render", "draft")).toBe(false);
	expect(await reader.queue.runNext(async () => "again")).toBe(false);
	const latest = { ...spec, version: 2, result: Type.Object({ text: Type.String() }) };
	const options = { scope: "jobs" };
	const next = await openJobs(reader.db, latest, options);
	expect(await next.upgradeFrom(spec, { result: (text) => ({ text }) })).toBe(1);
	await reader.db.close();
	const reopened = await open();
	expect(await reopened.queue.get("render")).toBeUndefined();
	expect(await (await openJobs(reopened.db, latest, options)).get("render")).toMatchObject({
		status: "completed",
		result: { text: "draft ready" },
	});
	await expect(openJobs(reopened.db, { ...spec, version: 2 }, options)).rejects.toThrow(/schema/i);
});
