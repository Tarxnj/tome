import { afterEach, expect, it, vi } from "vitest";
import { SessionPool, type SessionProcess, type SessionSource, type WorkerModuleChange } from "@tome/kit/workers";

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function sessions(
	options: { ids?: number[]; legacy?: boolean; fail?: (id: number, change: WorkerModuleChange) => boolean } = {},
) {
	vi.useFakeTimers();
	const history: string[] = [];
	const exits = new Map<number, (failed: boolean) => void>();
	const source: SessionSource = {
		settings: { files: ["original"] },
		runnable: async () => options.ids ?? [1, 2],
		exited: async (id) => {
			history.push(`exit${id}`);
		},
	};
	const pool = new SessionPool(source, (id): SessionProcess => {
		const task = Promise.withResolvers<boolean>();
		exits.set(id, task.resolve);
		history.push(`start${id}`);
		return {
			done: task.promise,
			lastActive: Date.now(),
			supportsBundles: !options.legacy,
			reload: () => history.push(`reload${id}`),
			syncProviders: () => history.push(`providers${id}`),
			async changeModules(change) {
				history.push(change.phase + id);
				if (options.fail?.(id, change)) throw new Error("rejected");
			},
			async close() {
				history.push(`close${id}`);
				task.resolve(false);
			},
		};
	});
	await vi.advanceTimersByTimeAsync(0);
	const publish = () => {
		history.push("saved");
	};
	return { source, history, pool, publish, exits };
}

it("stages every worker before publishing and activates only after saving", async () => {
	const { source, history, pool, publish } = await sessions();
	try {
		expect(pool.whenIdle(publish)).toBe(false);
		const pending = pool.changeModules(["new"], publish, "rev2");
		await expect(pool.changeModules([], publish)).rejects.toThrow(/unavailable/);
		await pending;
		expect(history).toEqual(["start1", "start2", "stage1", "stage2", "saved", "activate1", "activate2"]);
		expect(source.settings).toEqual({ files: ["new"], contract: "rev2" });
		pool.reload();
		pool.syncProviders();
		expect(history.slice(-4)).toEqual(["reload1", "reload2", "providers1", "providers2"]);
	} finally {
		await pool.close();
	}
	await expect(pool.changeModules([], publish)).rejects.toThrow(/unavailable/);
});

it.each(["commit", "reject"])("waits for an asynchronous module save before shutdown and %s", async (outcome) => {
	const { pool, source, history } = await sessions({ ids: [1] });
	const save = Promise.withResolvers<void>();
	const saving = Promise.withResolvers<void>();
	const pending = pool.changeModules(
		["version2"],
		() => {
			saving.resolve();
			return save.promise;
		},
		"next",
	);
	await saving.promise;
	const closed = pool.close();
	await vi.advanceTimersByTimeAsync(0);
	expect(history).toEqual(["start1", "stage1"]);
	expect(source.settings).toEqual({ files: ["original"] });
	if (outcome === "commit") {
		save.resolve();
		await pending;
		expect(source.settings).toEqual({ files: ["version2"], contract: "next" });
	} else {
		save.reject(new Error("write failed"));
		await expect(pending).rejects.toThrow("write failed");
		expect(source.settings).toEqual({ files: ["original"] });
	}
	await closed;
	expect(history.slice(-2)).toEqual([outcome === "commit" ? "activate1" : "rollback1", "close1"]);
});

it("rolls all workers back on failed preparation and on failed persistence", async () => {
	for (const failure of ["stage", "save"]) {
		const { pool, source, history } = await sessions({
			fail: (id, change) => failure === "stage" && change.phase === "stage" && id === 2,
		});
		try {
			await expect(
				pool.changeModules(
					["new"],
					() => {
						throw new Error("save");
					},
					"rev2",
				),
			).rejects.toThrow(failure === "stage" ? "rejected" : "save");
			expect(history.slice(-2)).toEqual(["rollback1", "rollback2"]);
			expect(source.settings).toEqual({ files: ["original"] });
		} finally {
			await pool.close();
		}
	}
});

it("replaces a worker that cannot activate a committed module", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const { pool, source, history, publish } = await sessions({
		fail: (id, change) => change.phase === "activate" && id === 1,
	});
	try {
		await pool.changeModules(["revision"], publish, "new");
		await vi.advanceTimersByTimeAsync(201);
		expect(history.slice(-3)).toEqual(["close1", "exit1", "start1"]);
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("activate"));
		expect(source.settings.files).toEqual(["revision"]);
	} finally {
		await pool.close();
	}
});

it("does not start a coordinated update with an incompatible launcher", async () => {
	const { pool, history, publish } = await sessions({ legacy: true });
	try {
		await expect(pool.changeModules(["new"], publish, "v1")).rejects.toThrow(/restart/);
		await pool.changeModules(["simple"], publish);
		expect(history.slice(-3)).toEqual(["activate1", "activate2", "saved"]);
	} finally {
		await pool.close();
	}
});

it("makes room for a waiting conversation and retires idle processes", async () => {
	const ids = [1, 2, 3, 4, 5];
	const { pool, history, publish } = await sessions({ ids });
	try {
		expect(history).toEqual(["start1", "start2", "start3", "start4"]);
		ids.shift();
		await vi.advanceTimersByTimeAsync(401);
		expect(history.slice(-3)).toEqual(["close1", "exit1", "start5"]);
		ids.length = 0;
		await vi.advanceTimersByTimeAsync(3400);
		expect(pool.whenIdle(publish)).toBe(true);
	} finally {
		await pool.close();
	}
});

it("retries failed queue reads and worker launches, then recovers after a worker crash", async () => {
	vi.useFakeTimers();
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const runnable = vi.fn(async () => [7]).mockRejectedValueOnce(new Error("queue unavailable"));
	const exited = vi.fn(async () => {}).mockRejectedValueOnce(new Error("failed receipt"));
	const task = Promise.withResolvers<boolean>();
	const replacement = Promise.withResolvers<boolean>();
	const launch = vi
		.fn(
			(): SessionProcess => ({
				done: replacement.promise,
				lastActive: Date.now(),
				reload() {},
				syncProviders() {},
				async close() {
					replacement.resolve(false);
					throw new Error("failed cleanup");
				},
			}),
		)
		.mockImplementationOnce(() => {
			throw new Error("launch failed");
		})
		.mockImplementationOnce(() => ({
			done: task.promise,
			lastActive: Date.now(),
			reload() {},
			syncProviders() {},
			async close() {},
		}));
	const pool = new SessionPool({ settings: { files: [] }, runnable, exited }, launch);
	await vi.advanceTimersByTimeAsync(401);
	expect(launch).toHaveBeenCalledTimes(2);
	task.reject(new Error("worker died"));
	await vi.advanceTimersByTimeAsync(999);
	expect(exited).toHaveBeenCalledWith(7, true);
	expect(launch).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(201);
	expect(launch).toHaveBeenCalledTimes(3);
	expect(exited).toHaveBeenCalledTimes(1);
	await pool.close();
	for (const message of ["queue unavailable", "launch failed", "worker died", "failed receipt", "failed cleanup"]) {
		expect(warn).toHaveBeenCalledWith(expect.stringContaining(message));
	}
});

it("ignores a queued session returned after the pool closes", async () => {
	const pending = Promise.withResolvers<number[]>();
	const launch = vi.fn(() => {
		throw new Error("unexpected launch");
	});
	const pool = new SessionPool(
		{ settings: { files: [] }, runnable: () => pending.promise, exited: async () => {} },
		launch,
	);
	await pool.close();
	pending.resolve([10]);
	await pending.promise;
	expect(launch).not.toHaveBeenCalled();
});

it("never commits a staged change after the host shuts down", async () => {
	const { pool, history, publish, source } = await sessions({ ids: [1] });
	const change = pool.changeModules(["new"], publish, "new");
	await pool.close();
	await expect(change).rejects.toThrow(/closing/);
	expect(source.settings).toEqual({ files: ["original"] });
	expect(history).toContain("rollback1");
	expect(history).not.toContain("saved");
});

it("closes a worker once when shutdown requests overlap", async () => {
	const { pool, history } = await sessions({ ids: [8] });
	await Promise.all([pool.close(), pool.close()]);
	expect(history).toEqual(["start8", "close8"]);
});

it("ignores a queue read interrupted by shutdown", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const queue = Promise.withResolvers<number[]>();
	const pool = new SessionPool(
		{ settings: { files: [] }, runnable: () => queue.promise, exited: async () => {} },
		() => {
			throw new Error("unexpected launch");
		},
	);
	await pool.close();
	queue.reject(new Error("database closed"));
	await expect(queue.promise).rejects.toThrow("database closed");
	expect(warning).not.toHaveBeenCalled();
});

it("publishes the same file selection that workers staged even if the caller reuses its array", async () => {
	const { pool, source, publish } = await sessions();
	try {
		const files = ["service.js"];
		const pending = pool.changeModules(files, publish, "first");
		files[0] = "other.js";
		await pending;
		expect(source.settings.files).toEqual(["service.js"]);
		files.length = 0;
		expect(source.settings.files).toEqual(["service.js"]);
	} finally {
		await pool.close();
	}
});

it("leaves an exited worker out of updates while its session recovers", async () => {
	const { pool, source, history, publish, exits } = await sessions({ ids: [1] });
	const receipt = Promise.withResolvers<void>();
	source.exited = () => receipt.promise;
	try {
		exits.get(1)?.(true);
		await vi.advanceTimersByTimeAsync(0);
		pool.reload();
		pool.syncProviders();
		await pool.changeModules(["second"], publish, "updated");
		await vi.advanceTimersByTimeAsync(400);
		expect(history).toEqual(["start1", "saved"]);
		receipt.resolve();
		await vi.advanceTimersByTimeAsync(1200);
		expect(history).toEqual(["start1", "saved", "start1"]);
		expect(source.settings.files).toEqual(["second"]);
	} finally {
		receipt.resolve();
		await pool.close();
	}
});

it("does not activate a worker that exited during publication or reserve its slot twice", async () => {
	const ids = [1, 2, 3, 4];
	const { pool, history, exits } = await sessions({
		ids,
		fail: (id, change) => id === 1 && change.phase === "activate",
	});
	try {
		await pool.changeModules(["next"], async () => {
			ids.shift();
			exits.get(1)?.(false);
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(history).not.toContain("activate1");
		expect(history).not.toContain("close1");
		ids.push(5, 6);
		ids.shift();
		await vi.advanceTimersByTimeAsync(400);
		expect(history).toContain("start6");
	} finally {
		await pool.close();
	}
});

it("waits for an idle worker's exit receipt when shutdown overlaps recovery", async () => {
	const ids = [1];
	const { pool, source, history } = await sessions({ ids });
	const receipt = Promise.withResolvers<void>();
	source.exited = vi.fn(() => receipt.promise);
	ids.length = 0;
	await vi.advanceTimersByTimeAsync(3400);
	expect(source.exited).toHaveBeenCalledTimes(1);
	const closed = vi.fn();
	const closing = pool.close().then(closed);
	await vi.advanceTimersByTimeAsync(0);
	try {
		expect(closed).not.toHaveBeenCalled();
		expect(history).toEqual(["start1", "close1"]);
	} finally {
		receipt.resolve();
		await closing;
	}
});

it("starts waiting conversations before retrying workers that failed with the queue still full", async () => {
	const ids = [1, 2, 3, 4, 5, 6];
	const { pool, history, exits } = await sessions({ ids });
	try {
		ids.pop();
		for (const id of [1, 2, 3, 4]) exits.get(id)?.(true);
		await vi.advanceTimersByTimeAsync(1_201);
		expect(history.slice(-4)).toEqual(["start5", "start1", "start2", "start3"]);
		ids.pop();
		await vi.advanceTimersByTimeAsync(401);
		expect(history.slice(-3)).toEqual(["close5", "exit5", "start4"]);
	} finally {
		await pool.close();
	}
});

it("shows only structured worker measurements, an idle process and time in the launch queue on demand", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(1000);
	let ids = [1, 2];
	const measure = vi.fn(async () => ({ pid: 20, rss: 7000000, heap: 100000, cpuMs: 120, uptimeMs: 300 }));
	const source = { settings: { files: ["privatefile"] }, runnable: async () => ids, exited: async () => {} };
	const pool = new SessionPool(
		source,
		() => {
			const shutdown = Promise.withResolvers<boolean>();
			return {
				lastActive: Date.now(),
				done: shutdown.promise,
				inspect: measure,
				syncProviders() {},
				reload() {},
				async close() {
					shutdown.resolve(false);
				},
			};
		},
		{ capacity: 1, idleMs: 1500, pollMs: 100 },
	);
	try {
		await vi.advanceTimersByTimeAsync(100);
		expect(measure).not.toHaveBeenCalled();
		expect(await pool.inspect()).toMatchObject({
			capacity: 1,
			updating: false,
			workers: [
				{ id: 1, phase: "running", since: 1000, sample: { pid: 20, heap: 100000 } },
				{ id: 2, phase: "queued", since: 1000 },
			],
		});
		expect(measure).toHaveBeenCalledOnce();
		ids = [];
		await vi.advanceTimersByTimeAsync(120);
		const snapshot = await pool.inspect();
		expect(snapshot.workers).toHaveLength(1);
		expect(snapshot.workers[0]?.phase).toBe("idle");
		expect(JSON.stringify(snapshot)).not.toContain("privatefile");
		await vi.advanceTimersByTimeAsync(2000);
		expect((await pool.inspect()).workers).toEqual([]);
	} finally {
		await pool.close();
	}
});
it("bounds slow worker inspection and rejects invalid pool options", async () => {
	vi.useFakeTimers();
	const source = { settings: { files: [] }, runnable: async () => [1], exited: async () => {} };
	const launch = () => ({
		lastActive: Date.now(),
		done: new Promise<boolean>(() => {}),
		inspect: () => new Promise<never>(() => {}),
		syncProviders() {},
		reload() {},
		async close() {},
	});
	for (const options of [{ capacity: 0 }, { idleMs: -1 }, { pollMs: 0 }, { inspectMs: -1 }])
		expect(() => new SessionPool(source, launch, options)).toThrow();
	const pool = new SessionPool(source, launch, { inspectMs: 100 });
	await vi.advanceTimersByTimeAsync(1);
	const sample = pool.inspect();
	await vi.advanceTimersByTimeAsync(110);
	expect((await sample).workers).toEqual([expect.objectContaining({ id: 1, phase: "running" })]);
	await pool.close();
});

it("shows starting, stopping and recovering workers without inspecting them", async () => {
	vi.useFakeTimers();
	const done = Promise.withResolvers<boolean>(),
		closing = Promise.withResolvers<void>(),
		recovery = Promise.withResolvers<void>();
	const inspect = vi.fn(async () => {
		throw Error("no sample");
	});
	let ready = false;
	const ids = [8];
	const pool = new SessionPool(
		{ settings: { files: [] }, runnable: async () => ids, exited: () => recovery.promise },
		() => ({
			lastActive: Date.now(),
			get ready() {
				return ready;
			},
			done: done.promise,
			inspect,
			syncProviders() {},
			reload() {},
			close: () => closing.promise,
		}),
		{ pollMs: 5, idleMs: 0 },
	);
	try {
		await vi.advanceTimersByTimeAsync(0);
		const started = Date.now();
		expect((await pool.inspect()).workers).toEqual([{ id: 8, phase: "starting", since: started }]);
		expect(inspect).not.toHaveBeenCalled();
		ready = true;
		await vi.advanceTimersByTimeAsync(5);
		const controller = new AbortController();
		expect((await pool.inspect(controller.signal)).workers).toEqual([{ id: 8, phase: "running", since: started }]);
		expect(inspect).toHaveBeenCalledOnce();
		ids.pop();
		await vi.advanceTimersByTimeAsync(5);
		expect((await pool.inspect()).workers).toEqual([{ id: 8, phase: "stopping", since: started }]);
		done.resolve(false);
		await vi.advanceTimersByTimeAsync(0);
		expect((await pool.inspect()).workers).toEqual([{ id: 8, phase: "recovering", since: started }]);
		expect(inspect).toHaveBeenCalledOnce();
	} finally {
		done.resolve(false);
		closing.resolve();
		recovery.resolve();
		await pool.close();
	}
});

it("validates versioned files before publishing to an empty pool", async () => {
	const ids: number[] = [];
	const { pool, source, publish, history } = await sessions({ ids });
	const gate = Promise.withResolvers<void>();
	const check = vi.fn(async (files: readonly string[], contract: string) => {
		expect(Object.isFrozen(files)).toBe(true);
		if (contract === "bad") throw new Error("inconsistent model");
		await gate.promise;
	});
	source.checkIdleModules = check;
	try {
		await expect(pool.changeModules(["a"], publish, "bad")).rejects.toThrow("inconsistent model");
		expect(source.settings).toEqual({ files: ["original"] });
		const input = ["b"];
		const update = pool.changeModules(input, publish, "good");
		input.push("c");
		ids.push(1);
		await vi.advanceTimersByTimeAsync(300);
		expect(history).toEqual([]);
		expect(check).toHaveBeenLastCalledWith(["b"], "good");
		gate.resolve();
		await update;
		await vi.advanceTimersByTimeAsync(300);
		expect(history).toEqual(["saved", "start1"]);
		expect(source.settings).toEqual({ files: ["b"], contract: "good" });
		await pool.changeModules(["d"], publish, "newer");
		expect(check).toHaveBeenCalledTimes(2);
	} finally {
		gate.resolve();
		await pool.close();
	}
});

it("keeps a worker available until its requested deadline unless queued work needs its slot", async () => {
	vi.useFakeTimers();
	let ids = [1];
	const closed: number[] = [];
	const host: SessionSource = { settings: { files: [] }, runnable: async () => ids, exited: async () => {} };
	const pool = new SessionPool(
		host,
		(id) => {
			const task = Promise.withResolvers<boolean>();
			return {
				lastActive: Date.now(),
				idleUntil: Date.now() + 10_000,
				done: task.promise,
				syncProviders() {},
				reload() {},
				async close() {
					closed.push(id);
					task.resolve(false);
				},
			};
		},
		{ capacity: 1 },
	);
	try {
		await vi.advanceTimersByTimeAsync(500);
		ids = [];
		await vi.advanceTimersByTimeAsync(5000);
		expect(closed).toEqual([]);
		ids = [2];
		await vi.advanceTimersByTimeAsync(700);
		expect(closed).toEqual([1]);
		ids = [];
		await vi.advanceTimersByTimeAsync(11000);
		expect(closed).toEqual([1, 2]);
	} finally {
		await pool.close();
	}
});

it("reports only acknowledged revisions and keeps a worker lost during activation visible until replacement", async () => {
	vi.useFakeTimers();
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const id = "a".repeat(64);
	const initial = [{ id, revision: "1".repeat(64) }];
	const next = [{ id, revision: "2".repeat(64) }];
	const recovering = Promise.withResolvers<void>();
	const paused = Promise.withResolvers<void>();
	let refuse = true;
	const saved = Promise.withResolvers<void>();
	const first = Promise.withResolvers<boolean>();
	let launched = 0;
	const pool = new SessionPool(
		{ settings: { files: ["old"] }, runnable: async () => [1, 2, 3], exited: () => recovering.promise },
		(worker) => {
			const done = worker === 1 && !launched++ ? first : Promise.withResolvers<boolean>();
			let modules = done === first || worker === 2 ? initial : next;
			return {
				done: done.promise,
				lastActive: Date.now(),
				supportsBundles: true,
				get moduleRevisions() {
					return worker === 3 ? undefined : modules;
				},
				reload() {},
				syncProviders() {},
				async changeModules(change) {
					if (refuse && change.phase === "stage" && worker === 2) throw Error("cannot load");
					if (change.phase !== "activate") return;
					if (worker === 1) throw new Error("stopped");
					await paused.promise;
					modules = next;
				},
				async close() {
					done.resolve(false);
				},
			};
		},
	);
	try {
		await vi.advanceTimersByTimeAsync(0);
		expect(pool.moduleStatus()).toEqual([
			{ id: 1, state: "reported", revisions: initial },
			{ id: 2, state: "reported", revisions: initial },
			{ id: 3, state: "unreported" },
		]);
		await expect(pool.changeModules(["broken"], saved.resolve, "rejected")).rejects.toThrow();
		expect(pool.moduleStatus()).toContainEqual({ id: 2, state: "reported", revisions: initial, rejected: true });
		refuse = false;
		const applying = pool.changeModules(["new"], saved.resolve, "version");
		await saved.promise;
		await first.promise;
		await vi.advanceTimersByTimeAsync(0);
		expect(pool.moduleStatus().filter(({ id }) => id === 1)).toEqual([{ id: 1, state: "retired" }]);
		recovering.resolve();
		await vi.advanceTimersByTimeAsync(0);
		expect(pool.moduleStatus()).toContainEqual({ id: 1, state: "retired" });
		expect(pool.moduleStatus()).toContainEqual({ id: 2, state: "reported", revisions: initial });
		paused.resolve();
		await applying;
		expect(pool.moduleStatus()).toContainEqual({ id: 2, state: "reported", revisions: next });
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("activate"));
		await vi.advanceTimersByTimeAsync(201);
		expect(pool.moduleStatus()).toContainEqual({ id: 1, state: "reported", revisions: next });
		expect(pool.moduleStatus()).toHaveLength(3);
	} finally {
		recovering.resolve();
		paused.resolve();
		await pool.close();
	}
});

it("keeps malformed worker revision reports separate from confirmed empty selections", async () => {
	vi.useFakeTimers();
	const id = "a".repeat(64);
	const pool = new SessionPool(
		{ settings: { files: [] }, runnable: async () => [1, 2, 3, 4, 5], exited: async () => {} },
		(worker) => {
			const done = Promise.withResolvers<boolean>();
			return {
				done: done.promise,
				lastActive: Date.now(),
				ready: worker !== 4,
				get moduleRevisions() {
					if (worker === 1) return [{ id, revision: "private" }];
					if (worker === 5) throw new Error("Worker unavailable");
					if (worker === 2)
						return [
							{ id, revision: "b".repeat(64) },
							{ id, revision: "c".repeat(64) },
						];
					return [];
				},
				reload() {},
				syncProviders() {},
				async close() {
					done.resolve(false);
				},
			};
		},
		{ capacity: 5 },
	);
	try {
		await vi.advanceTimersByTimeAsync(0);
		expect(pool.moduleStatus()).toEqual([
			{ id: 1, state: "unreported" },
			{ id: 2, state: "unreported" },
			{ id: 3, state: "reported", revisions: [] },
			{ id: 4, state: "starting" },
			{ id: 5, state: "unreported" },
		]);
	} finally {
		await pool.close();
	}
});
