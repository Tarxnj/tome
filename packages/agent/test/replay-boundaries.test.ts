import { expect, it, vi } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";
import { joinChildren } from "../src/workflows/index.ts";

it("injects a crash into the requested run and step even when both names contain colons", async () => {
	const engine = new ReplayTestEngine({ replayOnEveryStep: false });
	try {
		engine.register({
			workflows: [
				{ name: "test", run: (wf) => wf.step(wf.runId === "batch" ? "item:price" : "price", "price", null) },
			],
			activities: { price: async () => 12 },
		});
		engine.injectCrashAfterActivityOnce("batch:item", "price");
		for (const runId of ["batch", "batch:item"]) {
			await engine.startRun({ runId, workflow: "test", input: null });
			expect(await engine.waitForRun(runId)).toEqual({ status: "completed", value: 12 });
		}
		expect(engine.replayCount("batch")).toBe(1);
		expect(engine.replayCount("batch:item")).toBe(2);
	} finally {
		await engine.close();
	}
});

it("rearms concurrent sleep and inbox waits after the other activity commits", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(0);
	const engine = new ReplayTestEngine();
	let calls = 0;
	try {
		engine.register({
			workflows: [
				{
					name: "review",
					async run(wf) {
						const [, wake, price] = await Promise.all([
							wf.sleepUntil("due", 200),
							wf.waitForSignal("approve", [{ signal: "answer", key: "invoice" }]),
							wf.step("price", "price", null),
						]);
						return { wake, price };
					},
				},
			],
			activities: { price: async () => ++calls },
		});
		await engine.startRun({ workflow: "review", runId: "batch", input: null });
		await vi.advanceTimersByTimeAsync(10);
		expect(engine.replayCount("batch")).toBeGreaterThan(1);
		await engine.sendSignal({ runId: "batch", signal: "answer", key: "invoice", payload: true });
		await vi.advanceTimersByTimeAsync(189);
		expect(await engine.getRun("batch")).toEqual({ status: "running" });
		await vi.advanceTimersByTimeAsync(1);
		expect(await engine.getRun("batch")).toMatchObject({
			status: "completed",
			value: { price: 1, wake: { kind: "signal", value: true } },
		});
		expect(calls).toBe(1);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		await engine.close();
		vi.useRealTimers();
	}
});

it.each(["allSettled", "failFast"] as const)("keeps unfinished siblings alive when %s replays", async (policy) => {
	const engine = new ReplayTestEngine();
	const record = vi.fn(async () => "fast");
	try {
		engine.register({
			activities: { record },
			workflows: [
				{
					name: "leaf",
					async run(wf) {
						if (wf.runId === "fast") return wf.step("record", "record", null);
						await wf.waitForSignal("resume", [{ signal: "go", key: "slow" }]);
						return "slow";
					},
				},
				{
					name: "group",
					async run(wf) {
						const slow = await wf.startChild("slow", { runId: "slow", workflow: "leaf", input: null });
						const fast = await wf.startChild("fast", { runId: "fast", workflow: "leaf", input: null });
						return joinChildren(wf, "collect", [slow, fast], { policy });
					},
				},
			],
		});
		await engine.startRun({ runId: "group", workflow: "group", input: null });
		await expect.poll(() => engine.replayCount("group")).toBeGreaterThan(1);
		expect(await engine.getRun("slow")).toEqual({ status: "running" });
		await engine.sendSignal({ runId: "slow", signal: "go", key: "slow", payload: null });
		expect(await engine.waitForRun("group", AbortSignal.timeout(2000))).toEqual({
			status: "completed",
			value: [
				{ status: "completed", value: "slow" },
				{ status: "completed", value: "fast" },
			],
		});
		expect(record).toHaveBeenCalledOnce();
	} finally {
		await engine.close();
	}
});

it("cancels a child through its replayed handle and preserves the reason", async () => {
	const engine = new ReplayTestEngine();
	try {
		engine.register({
			activities: { review: async () => "withdraw" },
			workflows: [
				{ name: "draft", run: (wf) => wf.waitForSignal("hold", [{ signal: "publish", key: "article" }]) },
				{
					name: "editor",
					async run(wf) {
						const draft = await wf.startChild("draft", { runId: "article", workflow: "draft", input: null });
						const decision = await wf.step("review", "review", null);
						if (decision === "withdraw") await draft.cancel("Withdrawn");
						return draft.result();
					},
				},
			],
		});
		await engine.startRun({ runId: "editor", workflow: "editor", input: null });
		expect(await engine.waitForRun("editor", AbortSignal.timeout(2000))).toEqual({
			status: "completed",
			value: { status: "cancelled", reason: "Withdrawn" },
		});
		expect(engine.replayCount("editor")).toBeGreaterThan(1);
	} finally {
		await engine.close();
	}
});

it("preserves a winner recorded by an older indexed child wait", async () => {
	const engine = new ReplayTestEngine();
	let indexed = true;
	try {
		engine.register({
			activities: {},
			workflows: [
				{ name: "leaf", run: async (_, input) => input },
				{
					name: "select",
					async run(wf) {
						if (indexed) {
							indexed = false;
							return wf.waitForChild("winner:1", "second");
						}
						if (!wf.waitForAnyChild) throw new Error("Missing selection support");
						return wf.waitForAnyChild("winner", ["first", "second"]);
					},
				},
			],
		});
		for (const runId of ["first", "second"]) {
			await engine.startRun({ runId, workflow: "leaf", input: runId });
			await engine.waitForRun(runId);
		}
		await engine.startRun({ runId: "root", workflow: "select", input: null });
		expect(await engine.waitForRun("root")).toEqual({
			status: "completed",
			value: { runId: "second", outcome: { status: "completed", value: "second" } },
		});
	} finally {
		await engine.close();
	}
});

it("disposes an abandoned wait when the workflow returns rather than sleeping forever", async () => {
	const engine = new ReplayTestEngine();
	const cancelled = vi.fn();
	try {
		engine.register({
			activities: {},
			workflows: [
				{
					name: "last",
					async run(wf) {
						void wf.sleepUntil("distant", Date.now() + 60000).catch(cancelled);
						return 2;
					},
				},
			],
		});
		await engine.startRun({ runId: "last", workflow: "last", input: null });
		expect(await engine.waitForRun("last", AbortSignal.timeout(2000))).toEqual({ status: "completed", value: 2 });
		expect(cancelled).toHaveBeenCalledOnce();
	} finally {
		await engine.close();
	}
});

it.each(["success", "commit", "error"])("inherits a saved %s only for a declared activity rename", async (outcome) => {
	for (const previousActivity of [undefined, "another", "before"]) {
		const engine = new ReplayTestEngine();
		const calls: string[] = [];
		let passes = 0;
		try {
			engine.register({
				workflows: [
					{
						name: "change",
						async run(wf) {
							const name = ++passes === 1 ? "before" : "after";
							try {
								return await wf.step("load", name, null, previousActivity ? { previousActivity } : {});
							} catch (error) {
								if (!(error instanceof Error) || error.message !== "missing") throw error;
								await wf.step("retry-next", "recover", null);
								return "error";
							}
						},
					},
				],
				activities: {
					before: async (_, ctx) => {
						calls.push("before");
						if (outcome === "error") throw new Error("missing");
						if (outcome !== "commit") return outcome;
						if (!ctx.commit) throw new Error("Missing activity commit");
						return ctx.commit(async () => outcome);
					},
					after: async () => calls.push("after"),
					recover: async () => null,
				},
			});
			await engine.startRun({ workflow: "change", runId: "move", input: null });
			const result = await engine.waitForRun("move", AbortSignal.timeout(3_000));
			expect(calls).toEqual(["before"]);
			if (previousActivity === "before") expect(result).toEqual({ status: "completed", value: outcome });
			else
				expect(result).toMatchObject({
					status: "failed",
					error: { message: expect.stringMatching(/Replay mismatch.*load.*before.*after/) },
				});
		} finally {
			await engine.close();
		}
	}
});

it.each([
	["memory", InProcessEngine],
	["replay", ReplayTestEngine],
] as const)("reports a cleanup failure without losing the original activity error in %s", async (_kind, Engine) => {
	const onError = vi.fn();
	const cleanup = new Error("Child unreachable");
	const cancel = vi.spyOn(Engine.prototype, "cancelRun").mockRejectedValueOnce(cleanup);
	const engine = new Engine({ onError });
	try {
		engine.register({
			workflows: [
				{ name: "main", supervision: "manual", run: (wf) => wf.step("try", "work", null) },
				{ name: "child", run: (wf) => wf.waitForSignal("wait", [{ signal: "go", key: "child" }]) },
			],
			activities: {
				async work(_, ctx) {
					if (!ctx.startChild) throw new Error("no child support");
					await ctx.startChild("part", { runId: "part", workflow: "child", input: null });
					throw new Error("Original failure");
				},
			},
		});
		await engine.startRun({ runId: "one", workflow: "main", input: null });
		const result = await engine.waitForRun("one", AbortSignal.timeout(3000));
		expect(result).toMatchObject({ status: "failed", error: { message: "Original failure" } });
		expect(onError).toHaveBeenCalledWith(cleanup);
	} finally {
		cancel.mockRestore();
		await engine.close();
	}
});

it("uses the committed result without forcing a replay and reports the post-commit failure", async () => {
	const onError = vi.fn();
	const late = new Error("after save");
	const engine = new ReplayTestEngine({ onError, replayOnEveryStep: false });
	try {
		engine.register({
			workflows: [{ name: "review", run: (wf) => wf.step("act", "save", null) }],
			activities: {
				async save(_, ctx) {
					if (!ctx.commit) throw new Error("step transaction required");
					await ctx.commit(async () => ({ status: "saved" }));
					throw late;
				},
			},
		});
		await engine.startRun({ runId: "review", workflow: "review", input: null });
		expect(await engine.waitForRun("review")).toEqual({ status: "completed", value: { status: "saved" } });
		expect(onError).toHaveBeenCalledWith(late);
	} finally {
		await engine.close();
	}
});

it("retires an unfinished child when another step interrupts its activity for replay", async () => {
	const engine = new ReplayTestEngine();
	const started = Promise.withResolvers<void>();
	const hold = Promise.withResolvers<null>();
	let resumed = false;
	try {
		engine.register({
			workflows: [
				{
					name: "order",
					async run(wf) {
						const [job] = await Promise.all([wf.step("job", "job", null), wf.step("ready", "ready", null)]);
						return job;
					},
				},
				{ name: "part", run: (wf) => wf.waitForSignal("wait", [{ signal: "go", key: "part" }]) },
			],
			activities: {
				async job(_, ctx) {
					if (resumed) return "done";
					if (!ctx.startChild) throw new Error("no child support");
					await ctx.startChild("part", { runId: "part", workflow: "part", input: null });
					resumed = true;
					started.resolve();
					return hold.promise;
				},
				async ready() {
					await started.promise;
					return "ready";
				},
			},
		});
		await engine.startRun({ runId: "order", workflow: "order", input: null });
		await expect.poll(async () => (await engine.getRun("part"))?.status, { timeout: 1200 }).toBe("cancelled");
		expect(await engine.waitForRun("order")).toEqual({ status: "completed", value: "done" });
	} finally {
		hold.resolve(null);
		await engine.close();
	}
});
