import { expect, it } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";

it("retains key ancestry after settled intermediate run records are evicted", async () => {
	const engine = new InProcessEngine({ maxSettledRuns: 1 });
	const leafReady = Promise.withResolvers<void>();
	engine.register({
		workflows: [
			{
				name: "root",
				async run(ctx) {
					const middle = await ctx.startChild("middle", {
						runId: "middle",
						workflow: "middle",
						concurrencyKey: "key",
						input: null,
					});
					await middle.result();
					await ctx.waitForSignal("root", [{ signal: "go", key: "root" }]);
					return "root";
				},
			},
			{
				name: "middle",
				async run(ctx) {
					await ctx.startChild("leaf", {
						runId: "leaf",
						workflow: "leaf",
						concurrencyKey: "key",
						input: null,
						parentClosePolicy: "abandon",
					});
					return "middle";
				},
			},
			{
				name: "leaf",
				async run(ctx) {
					leafReady.resolve();
					await ctx.waitForSignal("leaf", [{ signal: "go", key: "leaf" }]);
					const deep = await ctx.startChild("deep", {
						runId: "deep",
						workflow: "done",
						concurrencyKey: "key",
						input: null,
					});
					return (await deep.result()).status;
				},
			},
			{
				name: "done",
				async run() {
					return "done";
				},
			},
		],
		activities: {},
	});
	try {
		await engine.startRun({ runId: "root", workflow: "root", concurrencyKey: "key", input: null });
		await leafReady.promise;
		await engine.waitForRun("middle");
		await engine.startRun({ runId: "evict", workflow: "done", input: null });
		await engine.waitForRun("evict");
		expect(await engine.getRun("middle")).toBeUndefined();
		await engine.sendSignal({ runId: "leaf", signal: "go", key: "leaf", payload: null });
		expect(await engine.waitForRun("leaf", AbortSignal.timeout(1_000))).toEqual({
			status: "completed",
			value: "completed",
		});
		await engine.sendSignal({ runId: "root", signal: "go", key: "root", payload: null });
		await engine.waitForRun("root");
	} finally {
		await engine.close();
	}
});

it("protects a requested result under eviction pressure and releases it when the waiter resumes", async () => {
	const engine = new InProcessEngine({ maxSettledRuns: 0 });
	const resume = Promise.withResolvers<void>();
	const waiting = Promise.withResolvers<void>();
	engine.register({
		workflows: [
			{
				name: "work",
				async run() {
					await resume.promise;
					return "saved";
				},
			},
			{
				name: "reader",
				async run(ctx) {
					const outcome = ctx.waitForChild("wait", "work");
					waiting.resolve();
					const result = await outcome;
					expect(await engine.getRun("work")).toEqual(result);
					return result.status;
				},
			},
		],
		activities: {},
	});
	try {
		await engine.startRun({ workflow: "work", runId: "work", input: null });
		await engine.startRun({ workflow: "reader", runId: "reader", input: null });
		await waiting.promise;
		const read = engine.waitForRun("reader");
		resume.resolve();
		expect(await read).toEqual({ status: "completed", value: "completed" });
		expect(await engine.getRun("work")).toBeUndefined();
		expect(await engine.getRun("reader")).toBeUndefined();
	} finally {
		resume.resolve();
		await engine.close();
	}
});

it.each(["in-process", "replay"])(
	"keeps FIFO order across cancellation and lets a child bypass unrelated owners on %s",
	async (kind) => {
		const engine = kind === "in-process" ? new InProcessEngine() : new ReplayTestEngine({ replayOnEveryStep: false });
		const ready = Promise.withResolvers<void>();
		const accepted: string[] = [];
		const job = (runId: string) => ({ runId, workflow: "task", concurrencyKey: "build", input: null });
		engine.register({
			workflows: [
				{
					name: "task",
					async run(ctx) {
						accepted.push(ctx.runId);
						if (ctx.runId === "owner") {
							await ready.promise;
							const a = await ctx.startChild("a", job("child-a"));
							const b = await ctx.startChild("b", job("child-b"));
							await Promise.all([a.result(), b.result()]);
						}
						if (ctx.runId === "child-a") await ctx.waitForSignal("go", [{ signal: "go", key: "k" }]);
						return ctx.runId;
					},
				},
			],
			activities: {},
		});
		try {
			for (const id of ["owner", "first", "cancelled", "last"]) await engine.startRun(job(id));
			await engine.cancelRun("cancelled");
			ready.resolve();
			await expect.poll(async () => (await engine.getRunRecord("child-b"))?.status).toBe("queued");
			expect(accepted).toEqual(["owner", "child-a"]);
			await engine.sendSignal({ runId: "child-a", signal: "go", key: "k", payload: null });
			expect(await engine.waitForRun("last", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: "last",
			});
			expect(accepted).toEqual(["owner", "child-a", "child-b", "first", "last"]);
		} finally {
			await engine.close();
		}
	},
);
