import { expectCapability } from "../../../test/expect-present.ts";
import { createModels } from "@tome/ai";
import type { ChildRunHandle, WorkflowContext } from "@tome/core/engine";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";
import { joinChildren, waitForAnyChild } from "../src/execution/child-runs.ts";
import { createRuntime, defineSignal, defineWorkflow } from "../src/index.ts";

describe("workflow registration and cancellation", () => {
	it("captures a signal payload before checking a run on an unbuffered engine", async () => {
		const engine = Object.assign(new InProcessEngine(), { buffersSignals: false });
		const job = defineWorkflow({
			name: "review",
			run: (ctx) => ctx.waitForSignal("wait", [{ signal: "answer", key: "one" }]),
		});
		const runtime = createRuntime({ models: createModels(), engine, ownsEngine: true, workflows: [job] });
		try {
			const run = await runtime.startWorkflow(job, null);
			const payload = { approved: false };
			const sent = run.signal("answer", "one", payload);
			payload.approved = true;
			expect(await sent).toBe("delivered");
			expect(await run.result()).toMatchObject({ status: "completed", value: { value: { approved: false } } });
		} finally {
			await runtime.close();
		}
	});

	it("rejects blank typed signal keys and preserves exact nonblank keys", () => {
		const notice = defineSignal({ name: "notice", schema: Type.String() });
		for (const key of ["", "  ", "\t"]) expect(() => notice.key(key)).toThrow(/key must be a non-empty string/);
		expect(notice.key(" in progress ")).toEqual({ signal: "notice", key: " in progress " });
	});
	it("skips a queued replay activity cancelled before its handler starts", async () => {
		const engine = new ReplayTestEngine();
		let calls = 0;
		engine.register({
			workflows: [
				{
					name: "send",
					async run(wf) {
						const result = wf.step("send", "deliver", null);
						void engine.cancelRun("one", "withdrawn");
						return result;
					},
				},
			],
			activities: { deliver: async () => ++calls },
		});
		try {
			await engine.startRun({ runId: "one", workflow: "send", input: null });
			expect(await engine.waitForRun("one", AbortSignal.timeout(2000))).toEqual({
				status: "cancelled",
				reason: "withdrawn",
			});
			expect(calls).toBe(0);
		} finally {
			await engine.close();
		}
	});

	it("keeps a waiting run addressable through invalid input and cancellation", async () => {
		const approval = defineSignal({ name: "approval", schema: Type.String({ minLength: 1 }) });
		const job = defineWorkflow({
			name: "decision",
			signals: [approval],
			async run(ctx) {
				await ctx.waitForSignal("wait", [approval.key("ticket")]);
				return null;
			},
		});
		const runtime = createRuntime({ models: createModels(), workflows: [job] });
		try {
			await expect(runtime.startWorkflow(" ", null)).rejects.toThrow(/non-empty/);
			await expect(runtime.startWorkflow(job, null, { concurrencyKey: "conversation:1" })).rejects.toThrow(
				/reserved conversation prefix/,
			);
			const run = await runtime.startWorkflow(job, null);
			const reopened = runtime.workflow(run.runId);
			await expect(reopened.signal(approval, "ticket", "")).rejects.toMatchObject({
				name: "SignalValidationError",
				signal: "approval",
				runId: run.runId,
			});
			expect(await run.status()).toEqual({ status: "running" });
			expect(await reopened.cancel("withdrawn")).toBe("cancelled");
			expect(await run.result()).toMatchObject({ status: "cancelled", reason: "withdrawn" });
			expect(await run.cancel()).toBe("settled");
		} finally {
			await runtime.close();
		}
	});

	it("starts implicit v1 workflow definition even when v2 is also registered and rejects typed version overrides", async () => {
		const wfV1 = defineWorkflow<null, { readonly v1Only: string }>({
			name: "versioned-wf",
			async run() {
				return { v1Only: "v1" };
			},
		});
		const wfV2 = defineWorkflow<null, { readonly v2Only: number }>({
			name: "versioned-wf",
			version: 2,
			async run() {
				return { v2Only: 2 };
			},
		});
		const runtime = createRuntime({
			models: createModels(),
			workflows: [wfV1, wfV2],
		});
		try {
			const h1 = await runtime.startWorkflow(wfV1, null);
			const h2 = await runtime.startWorkflow<null, { readonly v2Only: number }>("versioned-wf", null, {
				version: 2,
			});
			expect(await h1.result()).toEqual({ status: "completed", value: { v1Only: "v1" } });
			expect(await h2.result()).toEqual({ status: "completed", value: { v2Only: 2 } });

			// @ts-expect-error Typed WorkflowDefinition must not accept a version override
			await expect(runtime.startWorkflow(wfV1, null, { version: 2 })).rejects.toThrow("Cannot override version");
			const dynamicOpts: { readonly version?: number } = { version: 2 };
			// @ts-expect-error Typed WorkflowDefinition must reject variable options carrying version
			await expect(runtime.startWorkflow(wfV1, null, dynamicOpts)).rejects.toThrow("Cannot override version");
		} finally {
			await runtime.close();
		}
	});

	it.each(["interruption", "multiple", "one"])(
		"drains only cancelled children and preserves the cause (%s)",
		async (failure) => {
			const interruption = Object.assign(new Error("lease lost"), { name: "LeaseLostError" });
			const errors = [Error("first"), Error("second")];
			const drained: string[] = [];
			const fakeCtx: WorkflowContext = {
				runId: "r-parent",
				signal: new AbortController().signal,
				now: async () => 0,
				uuid: async () => "u",
				step: async () => {
					throw new Error("unexpected step");
				},
				sleepUntil: async () => {},
				waitForSignal: async () => ({ kind: "timeout" as const }),
				startChild: async () => {
					throw new Error("unused");
				},
				waitForChild: async (_, runId) => {
					drained.push(runId);
					return { status: "cancelled" as const };
				},
				waitForAnyChild: async () => ({
					runId: "c1",
					outcome: { status: "failed" as const, error: { message: "boom" } },
				}),
				nonCancellable: (fn) => fn(),
			};
			const children: ChildRunHandle[] = [
				{
					runId: "c1",
					result: async () => ({ status: "failed", error: { message: "boom" } }),
					cancel: async () => {
						throw errors[0];
					},
				},
				{
					runId: "c2",
					result: async () => ({ status: "cancelled" }),
					cancel: async () => {
						if (failure === "interruption") throw interruption;
						if (failure === "multiple") throw errors[1];
					},
				},
			];
			const result = joinChildren(fakeCtx, "join", children, { policy: "failFast" });
			children.length = 0;
			if (failure === "multiple") await expect(result).rejects.toMatchObject({ name: "AggregateError", errors });
			else await expect(result).rejects.toBe(failure === "interruption" ? interruption : errors[0]);
			expect(drained).toEqual(failure === "one" ? ["c2"] : []);
		},
	);

	it("rejects starting an unregistered WorkflowDefinition that collides on name and version", async () => {
		const registered = defineWorkflow<null, { readonly ok: true }>({
			name: "same-name",
			version: 1,
			async run() {
				return { ok: true };
			},
		});
		const unregistered = defineWorkflow<null, { readonly different: string }>({
			name: "same-name",
			version: 1,
			async run() {
				return { different: "never" };
			},
		});
		const runtime = createRuntime({ models: createModels(), workflows: [registered] });
		try {
			const h = await runtime.startWorkflow(registered, null);
			expect(await h.result()).toEqual({ status: "completed", value: { ok: true } });
			await expect(runtime.startWorkflow(unregistered, null)).rejects.toThrow(/not the registered definition/i);
		} finally {
			await runtime.close();
		}
	});

	it.each(["in-process", "replay-test"] as const)(
		"never runs the body of a cancelled queued workflow in %s",
		async (kind) => {
			const engine = kind === "in-process" ? new InProcessEngine() : new ReplayTestEngine();
			let secondBodyRuns = 0;
			const hold = defineWorkflow<null, string>({
				name: "hold-key",
				async run(wf) {
					await wf.waitForSignal("release", [{ signal: "release", key: "k" }]);
					return "released";
				},
			});
			const queuedWf = defineWorkflow<null, string>({
				name: "queued-wf",
				async run() {
					secondBodyRuns++;
					return "ran";
				},
			});
			engine.register({ workflows: [hold, queuedWf], activities: {} });
			try {
				await engine.startRun({ runId: "r-hold", workflow: "hold-key", concurrencyKey: "lock-1", input: null });
				await engine.startRun({ runId: "r-queued", workflow: "queued-wf", concurrencyKey: "lock-1", input: null });
				const cancelling = engine.cancelRun("r-queued", "cancelled while queued");
				await engine.sendSignal({ runId: "r-hold", signal: "release", key: "k", payload: null });
				expect(await cancelling).toBe("cancelled");
				expect(await engine.waitForRun("r-hold")).toEqual({ status: "completed", value: "released" });
				expect(await engine.waitForRun("r-queued")).toEqual({
					status: "cancelled",
					reason: "cancelled while queued",
				});
				expect(secondBodyRuns).toBe(0);
			} finally {
				await engine.close();
			}
		},
	);

	it("cancels unawaited activity children on step timeout and cancels supervised children when parent aborts during drain in ReplayTestEngine", async () => {
		const engine = new ReplayTestEngine();
		engine.register({
			workflows: [
				{
					name: "child-wait",
					async run(wf) {
						await wf.waitForSignal("forever", [{ signal: "never", key: "k" }]);
						return "done";
					},
				},
				{
					name: "parent-timeout",
					async run(wf) {
						try {
							await wf.step("s1", "spawnAndHang", null, { timeoutMs: 25 });
						} catch (error) {
							if (!(error instanceof Error) || !error.message.includes("timed out")) throw error;
							return "recovered";
						}
						throw new Error("Expected the activity to time out");
					},
				},
				{
					name: "supervised-parent",
					supervision: "drain",
					async run(wf) {
						await wf.startChild("c1", { runId: "sup-child", workflow: "child-wait", input: null });
						return "returning-while-child-runs";
					},
				},
			],
			activities: {
				spawnAndHang: async (_input, actCtx) => {
					await expectCapability(actCtx, "startChild").startChild("c1", {
						runId: "act-child",
						workflow: "child-wait",
						input: null,
					});
					await new Promise(() => {});
					return null;
				},
			},
		});
		try {
			await engine.startRun({ runId: "p-timeout", workflow: "parent-timeout", input: null });
			expect(await engine.waitForRun("p-timeout")).toEqual({ status: "completed", value: "recovered" });
			expect((await engine.waitForRun("act-child", AbortSignal.timeout(3000))).status).toBe("cancelled");

			await engine.startRun({ runId: "p-sup", workflow: "supervised-parent", input: null });
			await expect.poll(async () => (await engine.getRunRecord("p-sup"))?.status).toBe("completing");
			await engine.cancelRun("p-sup", "abort during drain");
			for (const runId of ["p-sup", "sup-child"]) {
				expect((await engine.waitForRun(runId, AbortSignal.timeout(3000))).status).toBe("cancelled");
			}
		} finally {
			await engine.close();
		}
	});

	it("normalizes undefined optional fields in SignalValidator.check and undefined outputs in InProcessEngine and ReplayTestEngine", async () => {
		const sig = defineSignal({
			name: "opt",
			schema: Type.Object({ ok: Type.Boolean(), note: Type.Optional(Type.String()) }),
		});
		expect(sig.check({ ok: true, note: undefined })).toBe(true);

		const inProc = new InProcessEngine();
		const replay = new ReplayTestEngine();
		inProc.register({
			workflows: [
				{
					name: "ret-undef",
					async run() {
						return undefined as unknown as null;
					},
				},
			],
			activities: {},
		});
		replay.register({
			workflows: [
				{
					name: "ret-opt-undef",
					async run() {
						return { a: 1, b: undefined } as unknown as { a: number };
					},
				},
			],
			activities: {},
		});
		try {
			await inProc.startRun({ runId: "u1", workflow: "ret-undef", input: null });
			expect(await inProc.waitForRun("u1")).toEqual({ status: "completed", value: null });
			await replay.startRun({ runId: "u2", workflow: "ret-opt-undef", input: null });
			expect(await replay.waitForRun("u2")).toEqual({ status: "completed", value: { a: 1 } });
		} finally {
			await inProc.close();
			await replay.close();
		}
	});

	it("retries ReplayTestEngine activity child after cancellation and rejects duplicate startChild asynchronously", async () => {
		const engine = new ReplayTestEngine();
		let attempt = 0;
		let duplicateRejectedAsync = false;
		engine.register({
			workflows: [
				{
					name: "child-ok",
					async run(_wf, input) {
						return input;
					},
				},
				{
					name: "parent-retry",
					async run(wf) {
						const dup = wf.startChild("dup", { runId: "dup-1", workflow: "child-ok", input: "a" });
						await dup;
						const second = wf.startChild("dup", { runId: "dup-2", workflow: "child-ok", input: "b" });
						await second.catch(() => {
							duplicateRejectedAsync = true;
						});
						return wf.step("s", "retryAct", null, { retry: { maxAttempts: 2, initialDelayMs: 0 } });
					},
				},
			],
			activities: {
				retryAct: async (_input, act) => {
					attempt++;
					const child = await expectCapability(act, "startChild").startChild("sub", {
						runId: `sub-${attempt}`,
						workflow: "child-ok",
						input: `ok-${attempt}`,
					});
					if (attempt === 1) {
						await child.cancel("retry");
						throw new Error("retry");
					}
					const outcome = await child.result();
					if (outcome.status !== "completed") throw new Error("unexpected");
					return outcome.value;
				},
			},
		});
		try {
			await engine.startRun({ runId: "p-retry", workflow: "parent-retry", input: null });
			expect(await engine.waitForRun("p-retry")).toEqual({ status: "completed", value: "ok-2" });
			expect(duplicateRejectedAsync).toBe(true);
		} finally {
			await engine.close();
		}
	});
});

it("replays the recorded error and branch version after a later activity crashes", async () => {
	const engine = new ReplayTestEngine();
	let attempts = 0;
	let finished = 0;
	engine.register({
		workflows: [
			{
				name: "report",
				async run(wf) {
					if (!wf.version) throw new Error("Missing version support");
					const revision = await wf.version("format", 1, 3);
					let code = "";
					try {
						await wf.step("lookup", "unavailable", null, { retry: { maxAttempts: 1 } });
					} catch (error) {
						if (!(error instanceof Error) || !("code" in error)) throw error;
						code = String(error.code);
					}
					const result = await wf.step("finish", "save", null);
					return { revision, code, result };
				},
			},
		],
		activities: {
			unavailable: async () => {
				attempts++;
				throw Object.assign(new Error("Offline"), { code: "OFFLINE" });
			},
			save: async () => ++finished,
		},
	});
	try {
		engine.injectCrashAfterActivityOnce("report-1", "finish");
		await engine.startRun({ runId: "report-1", workflow: "report", input: null });
		expect(await engine.waitForRun("report-1")).toEqual({
			status: "completed",
			value: { revision: 3, code: "OFFLINE", result: 2 },
		});
		expect(attempts).toBe(1);
		expect(engine.replayCount("report-1")).toBeGreaterThan(1);
	} finally {
		await engine.close();
	}
});

it.each(["in-process", "replay-test"])(
	"rejects invalid deadlines and version ranges without parking in %s",
	async (kind) => {
		const engine = kind === "in-process" ? new InProcessEngine() : new ReplayTestEngine();
		engine.register({
			workflows: [
				{
					name: "validate",
					async run(wf) {
						if (!wf.version) throw new Error("Missing version support");
						await expect(wf.sleepUntil("sleep", NaN)).rejects.toThrow(/finite/);
						await expect(
							wf.waitForSignal("signal", [{ signal: "ack", key: "x" }], { deadlineMs: Infinity }),
						).rejects.toThrow(/finite/);
						await expect(wf.version("format", 2, 1)).rejects.toThrow(/range/);
						await expect(wf.version("format", 1, Number.MAX_SAFE_INTEGER + 1)).rejects.toThrow(/range/);
						return await wf.version("format", 1, 2);
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ workflow: "validate", runId: "invalid", input: null });
			expect(await engine.waitForRun("invalid")).toEqual({ status: "completed", value: 2 });
		} finally {
			await engine.close();
		}
	},
);

it("child selection rejects an empty group and preserves adapter step keys", async () => {
	const keys: string[] = [];
	const children = {
		async waitForChild(key: string) {
			keys.push(key);
			return { status: "cancelled" as const };
		},
	};
	await expect(waitForAnyChild(children, "wait:4", [])).rejects.toThrow("at least one");
	expect(keys).toEqual([]);
	await expect(waitForAnyChild(children, "wait:4", ["a", "b"])).resolves.toEqual({
		runId: "a",
		outcome: { status: "cancelled" },
	});
	expect(keys).toEqual(["wait:4:0", "wait:4:1"]);
	const recorded = {
		...children,
		async waitForAnyChild(key: string) {
			keys.push(key);
			return { runId: "b", outcome: { status: "cancelled" as const } };
		},
	};
	await expect(waitForAnyChild(recorded, "wait:4", ["a", "b"])).resolves.toMatchObject({ runId: "b" });
	expect(keys).toEqual(["wait:4:0", "wait:4:1", "wait:4"]);
});

it("validates workflow and signal metadata at the public boundary", () => {
	const complete = async () => null;
	expect(() => defineWorkflow({ name: "  ", run: complete })).toThrow("non-empty");
	const invalid = { name: "missing", run: complete };
	Reflect.deleteProperty(invalid, "run");
	expect(() => defineWorkflow(invalid)).toThrow("run()");
	for (const version of [0, -2, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
		expect(() => defineWorkflow({ name: "test", run: complete, version })).toThrow(RangeError);
		expect(() => defineSignal({ name: "notice", schema: Type.String(), version })).toThrow(RangeError);
	}
	const signal = defineSignal({ name: "changed", schema: Type.Object({ text: Type.String() }) });
	const cyclic: Record<string, unknown> = { text: "present" };
	cyclic.extra = cyclic;
	expect(signal.check(cyclic)).toBe(false);
	expect(() => signal.parse(cyclic)).toThrow('Invalid payload for signal "changed"');
});

it("rejects a child selected outside the active wait set by a custom adapter", async () => {
	await expect(
		waitForAnyChild(
			{
				waitForAnyChild: async () => ({ runId: "previous", outcome: { status: "cancelled" } }),
				waitForChild: async () => ({ status: "cancelled" }),
			},
			"choose",
			["next"],
		),
	).rejects.toThrow("Invalid child selection");
});

for (const Engine of [InProcessEngine, ReplayTestEngine]) {
	it(`joins successful siblings in order under fail-fast supervision on ${Engine.name}`, async () => {
		const engine = new Engine();
		engine.register({
			workflows: [
				{ name: "leaf", run: async (_wf, arg) => arg },
				{
					name: "group",
					async run(wf) {
						const jobs = await Promise.all(
							["left", "right"].map((runId) => wf.startChild(runId, { runId, workflow: "leaf", input: runId })),
						);
						const joined = joinChildren(wf, "collect", jobs, { policy: "failFast" });
						jobs.reverse();
						return (await joined).map((r) => (r.status === "completed" ? r.value : null));
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ runId: "join", workflow: "group", input: null });
			expect(await engine.waitForRun("join", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: ["left", "right"],
			});
		} finally {
			await engine.close();
		}
	});
}
