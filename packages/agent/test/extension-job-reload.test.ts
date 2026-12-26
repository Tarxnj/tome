import { createModels, fauxProvider } from "@tome/ai";
import { expect, it } from "vitest";
import { createRegistry, createRuntime, defineExtension, defineWorkflow } from "../src/index.ts";

it("rejects a duplicate signal without publishing a broken extension generation", async () => {
	const first = defineWorkflow({ name: "lookup", run: async () => "original" });
	const registry = createRegistry([defineExtension({ name: "jobs", workflows: [first] })]);
	const runtime = createRuntime({ models: createModels(), registry });
	try {
		const before = registry.version();
		const signal = { name: "repeat", parse: () => null };
		const broken = { ...first, name: "invalid", signals: [signal, signal] };
		expect(() => registry.reload([defineExtension({ name: "jobs", workflows: [broken] })])).toThrow(
			/duplicate signal/,
		);
		expect(registry.version()).toBe(before);
		expect(await (await runtime.startWorkflow(first, null)).result()).toEqual({
			status: "completed",
			value: "original",
		});
		await expect(runtime.startWorkflow("invalid", null)).rejects.toThrow(/Unknown workflow/);
	} finally {
		await runtime.close();
	}
});

it("selects only current versions for new starts while a retired version can finish", async () => {
	const first = defineWorkflow({ name: " lookup ", run: async () => "current" });
	const newer = defineWorkflow({
		name: "lookup",
		version: 2,
		async run(ctx) {
			await ctx.waitForSignal("wait", [{ signal: "release", key: "1" }]);
			return "retired";
		},
	});
	const registry = createRegistry([defineExtension({ name: "jobs", workflows: [newer, first] })]);
	const runtime = createRuntime({ models: createModels(), registry });
	try {
		const active = await runtime.startWorkflow("lookup", null);
		registry.reload([defineExtension({ name: "jobs", workflows: [first] })]);
		await active.signal("release", "1", null);
		expect(await active.result()).toEqual({ status: "completed", value: "retired" });
		await expect(runtime.startWorkflow("lookup", null, { version: 2 })).rejects.toThrow(/version 2/);
		await expect(runtime.startWorkflow(newer, null)).rejects.toThrow(/registered definition/);
		for (const key of ["lookup", first] as const) {
			const next = await runtime.startWorkflow(key, null);
			expect(await next.result()).toEqual({ status: "completed", value: "current" });
		}
		registry.uninstall("jobs");
		await expect(runtime.startWorkflow("lookup", null)).rejects.toThrow(/Unknown workflow/);
	} finally {
		await runtime.close();
	}
});

it("hot-reloads extensions carrying background workflows and activities live after runtime startup", async () => {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);

	const makeJobExt = (versionLabel: string) =>
		defineExtension({
			name: "live-jobs",
			workflows: [
				defineWorkflow({
					name: "live.echo",
					async run(wf) {
						return wf.step("s1", "live.act", null);
					},
				}),
			],
			activities: {
				"live.act": async () => `job:${versionLabel}`,
			},
		});

	const registry = createRegistry([makeJobExt("v1")]);
	const runtime = createRuntime({ models, registry });
	try {
		const h1 = await runtime.startWorkflow("live.echo", null, { runId: "live-job-1" });
		expect(await h1.result()).toEqual({ status: "completed", value: "job:v1" });

		registry.reload([makeJobExt("v2")]);

		const h2 = await runtime.startWorkflow("live.echo", null, { runId: "live-job-2" });
		expect(await h2.result()).toEqual({ status: "completed", value: "job:v2" });
	} finally {
		await runtime.close();
	}
});

it("leaves the current job callable when an extension supplies a workflow without a run function", async () => {
	const job = { name: " report ", run: async () => "ready" };
	const registry = createRegistry([defineExtension({ name: "reports", workflows: [job] })]);
	const runtime = createRuntime({ models: createModels(), registry });
	try {
		const incomplete = { ...job };
		Reflect.deleteProperty(incomplete, "run");
		const before = registry.version();
		expect(() => registry.reload([defineExtension({ name: "reports", workflows: [incomplete] })])).toThrow(/run/);
		expect(registry.version()).toBe(before);
		for (const target of [job, "report"] as const) {
			expect(await (await runtime.startWorkflow(target, null)).result()).toEqual({
				status: "completed",
				value: "ready",
			});
		}
	} finally {
		await runtime.close();
	}
});
