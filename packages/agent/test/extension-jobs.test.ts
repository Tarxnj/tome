import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { createModels } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import {
	createRegistry,
	createRuntime,
	defineAgent,
	defineExtension,
	defineWorkflow,
	InProcessEngine,
	SqliteConversationStore,
} from "../src/index.ts";

const job = defineWorkflow({
	name: "app.extension-job",
	async run(ctx, input: { readonly ticket: string }) {
		const receipt = await ctx.step("submit", "jobs.submit", input);
		const wake = await ctx.waitForSignal<{ readonly accepted: boolean }>("approval", [
			{ signal: "approve", key: input.ticket },
		]);
		if (wake.kind !== "signal") throw new Error("Expected approval");
		return { receipt, accepted: wake.value.accepted };
	},
});

function jobsExtension() {
	return defineExtension({
		name: "jobs",
		workflows: [job],
		activities: { "jobs.submit": async (input: { readonly ticket: string }) => `submitted:${input.ticket}` },
	});
}

describe("startup extension jobs", () => {
	it("runs a startup blueprint's self-contained workflow and activity, with signal and duplicate run identity", async () => {
		const agent = defineAgent({ name: "service", extensions: [jobsExtension()] });
		const runtime = createRuntime({ models: createModels(), agents: [agent] });
		try {
			const first = await runtime.startWorkflow(job, { ticket: "T1" }, { runId: "ticket-T1" });
			const duplicate = await runtime.startWorkflow(job, { ticket: "ignored" }, { runId: "ticket-T1" });
			expect(first.created).toBe(true);
			expect(duplicate.created).toBe(false);
			await first.signal("approve", "T1", { accepted: true });
			expect(await first.result()).toEqual({
				status: "completed",
				value: { receipt: "submitted:T1", accepted: true },
			});
		} finally {
			await runtime.close();
		}
	});

	it("collects jobs from the supplied registry and combines them with direct registrations", async () => {
		const registry = createRegistry([jobsExtension()]);
		const direct = defineWorkflow({
			name: "app.direct",
			async run(ctx) {
				return ctx.step("call", "jobs.submit", { ticket: "direct" });
			},
		});
		const runtime = createRuntime({ models: createModels(), registry, workflows: [direct] });
		try {
			expect(await (await runtime.startWorkflow(direct, null)).result()).toEqual({
				status: "completed",
				value: "submitted:direct",
			});
		} finally {
			await runtime.close();
		}
	});

	it("reopens a journaled extension job without repeating its completed activity", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		let calls = 0;
		const extension = defineExtension({
			name: "durable-jobs",
			workflows: [job],
			activities: {
				"jobs.submit": async (input: { readonly ticket: string }) => {
					calls++;
					return `submitted:${input.ticket}`;
				},
			},
		});
		const open = async () =>
			createRuntime({
				models: createModels(),
				extensions: [extension],
				ownsStore: true,
				ownsEngine: true,
				store: await SqliteConversationStore.open(db),
				engine: await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: false }),
			});
		let runtime = await open();
		try {
			await runtime.startWorkflow(job, { ticket: "persisted" }, { runId: "persisted-job" });
			await vi.waitFor(async () =>
				expect((await runtime.engine.getRunRecord?.("persisted-job"))?.status).toBe("suspended"),
			);
			await runtime.close();
			runtime = await open();
			const recovered = await runtime.startWorkflow(job, { ticket: "ignored" }, { runId: "persisted-job" });
			expect(recovered.created).toBe(false);
			await recovered.signal("approve", "persisted", { accepted: true });
			expect(await recovered.result()).toEqual({
				status: "completed",
				value: { receipt: "submitted:persisted", accepted: true },
			});
			expect(calls).toBe(1);
		} finally {
			await runtime.close();
			await db.close();
		}
	});

	it.each([
		["invalid version", () => ({ workflows: [{ ...job, version: 0 }] }), /positive integer/],
		["empty activity", () => ({ activities: { " ": async () => null } }), /Invalid custom activity/],
		["duplicate workflow", () => ({ workflows: [job], extensions: [jobsExtension()] }), /Duplicate workflow/],
		[
			"duplicate activity",
			() => ({ activities: { " jobs.submit ": async () => null }, extensions: [jobsExtension()] }),
			/Duplicate activity/,
		],
		[
			"built-in workflow",
			() => ({
				extensions: [
					defineExtension({
						name: "bad",
						workflows: [
							defineWorkflow({
								name: "tome.agentLoop",
								async run() {
									return null;
								},
							}),
						],
					}),
				],
			}),
			/built-in workflow/,
		],
		[
			"built-in activity",
			() => ({ extensions: [defineExtension({ name: "bad", activities: { " turn.prepare ": async () => null } })] }),
			/built-in activity/,
		],
	] as const)("rejects %s before touching an externally supplied engine", async (_name, options, error) => {
		const engine = new InProcessEngine();
		const register = vi.spyOn(engine, "register");
		let runtime: ReturnType<typeof createRuntime> | undefined;
		try {
			expect(() => {
				runtime = createRuntime({ models: createModels(), engine, ...options() });
			}).toThrow(error);
			expect(register).not.toHaveBeenCalled();
		} finally {
			await runtime?.close();
			await engine.close();
		}
	});

	it("runs a newly installed extension job and rejects a conflicting reload atomically", async () => {
		const registry = createRegistry([defineExtension({ name: "initial" })]);
		const runtime = createRuntime({ models: createModels(), registry });
		try {
			registry.install(jobsExtension());
			const first = await runtime.startWorkflow(job, { ticket: "late" }, { runId: "late-job" });
			await first.signal("approve", "late", { accepted: true });
			expect(await first.result()).toEqual({
				status: "completed",
				value: { receipt: "submitted:late", accepted: true },
			});
			const before = registry.snapshot();
			expect(() => registry.reload([defineExtension({ name: "conflict", workflows: [job] })])).toThrow(
				/Duplicate workflow/,
			);
			expect(registry.snapshot()).toBe(before);
			const updated = { ...jobsExtension(), activities: { "jobs.submit": async () => "updated" } };
			registry.install(updated);
			const next = await runtime.startWorkflow(job, { ticket: "next" }, { runId: "updated-job" });
			await next.signal("approve", "next", { accepted: false });
			expect(await next.result()).toEqual({ status: "completed", value: { receipt: "updated", accepted: false } });
		} finally {
			await runtime.close();
		}
	});
});

describe("registration collisions", () => {
	it("rejects normalized duplicate direct activity names rather than silently replacing an implementation", async () => {
		const engine = new InProcessEngine();
		const register = vi.spyOn(engine, "register");
		let runtime: ReturnType<typeof createRuntime> | undefined;
		try {
			expect(() => {
				runtime = createRuntime({
					models: createModels(),
					engine,
					activities: {
						"jobs.submit": async () => "first",
						" jobs.submit ": async () => "second",
					},
				});
			}).toThrow(/Duplicate activity/);
			expect(register).not.toHaveBeenCalled();
		} finally {
			await runtime?.close();
			await engine.close();
		}
	});

	it("rejects duplicate initial extension names instead of running both hooks under one identity", () => {
		expect(() => createRegistry([defineExtension({ name: "same" }), defineExtension({ name: "same" })])).toThrow(
			/Duplicate extension/,
		);
	});
});

it("publishes all jobs in a new agent together or leaves the registry unchanged", async () => {
	const registry = createRegistry();
	const runtime = createRuntime({ models: createModels(), registry });
	const extra = defineExtension({ name: "activity", activities: { "jobs.submit": async () => "duplicate" } });
	const reports = jobsExtension();
	try {
		const before = registry.snapshot();
		const failing = defineAgent({ name: "reports", extensions: [reports, extra] });
		await expect(runtime.fromAgent(failing)).rejects.toThrow(/Duplicate activity/);
		expect(registry.snapshot()).toBe(before);
		await expect(runtime.startWorkflow(job, { ticket: "unavailable" })).rejects.toThrow(/Unknown workflow/);
		const events: number[] = [];
		const unsubscribe = registry.subscribe(() => events.push(registry.snapshot().installed().length));
		try {
			const second = defineExtension({ name: "follow-up", activities: { follow: async () => null } });
			await runtime.fromAgent(defineAgent({ name: "reports", extensions: [reports, second] }));
			expect(events).toEqual([2]);
			const task = await runtime.startWorkflow(job, { ticket: "present" });
			await task.signal("approve", "present", { accepted: true });
			expect(await task.result()).toMatchObject({ status: "completed", value: { accepted: true } });
		} finally {
			unsubscribe();
		}
	} finally {
		await runtime.close();
	}
});

it("checks all startup agent jobs before changing a supplied registry", () => {
	const registry = createRegistry();
	const before = registry.snapshot();
	const reports = defineAgent({ name: "reports", extensions: [jobsExtension()] });
	const duplicate = defineExtension({ name: "second", workflows: [job] });
	const reviewer = defineAgent({ name: "reviewer", extensions: [duplicate] });
	expect(() => createRuntime({ models: createModels(), registry, agents: [reports, reviewer] })).toThrow(
		/Duplicate workflow/,
	);
	expect(registry.snapshot()).toBe(before);
});

it("uses installed jobs in a read-only registry and names missing contributions", async () => {
	const current = jobsExtension();
	const registry = createRegistry([current]);
	const runtime = createRuntime({
		models: createModels(),
		registry: { snapshot: () => registry.snapshot(), subscribe: (listener) => registry.subscribe(listener) },
	});
	try {
		await runtime.fromAgent(defineAgent({ name: "working", extensions: [current] }));
		const unavailable = defineExtension({ name: "missing-jobs" });
		const blueprint = defineAgent({ name: "draft", extensions: [current, unavailable] });
		await expect(runtime.fromAgent(blueprint)).rejects.toThrow(/read-only registry: missing-jobs/);
		await expect(runtime.reloadAgent(blueprint)).rejects.toThrow(/draft.*registry is read-only/);
		expect(registry.version()).toBe(0);
		expect(registry.snapshot().installed()).toEqual([current]);
	} finally {
		await runtime.close();
	}
});
