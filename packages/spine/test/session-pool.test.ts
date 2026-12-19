import { afterEach, expect, it, vi } from "vitest";
import { SessionPool, type SessionProcess, type SessionSource, type WorkerModuleChange } from "@tome/spine/workers";

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function sessions(
	options: { ids?: number[]; legacy?: boolean; fail?: (id: number, change: WorkerModuleChange) => boolean } = {},
) {
	vi.useFakeTimers();
	const history: string[] = [];
	const source: SessionSource = {
		settings: { files: ["original"] },
		runnable: async () => options.ids ?? [1, 2],
		exited: async (id) => {
			history.push(`exit${id}`);
		},
	};
	const pool = new SessionPool(source, (id): SessionProcess => {
		const task = Promise.withResolvers<boolean>();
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
	return { source, history, pool, publish };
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
