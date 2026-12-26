import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import type { DurableEngine, WorkflowContext } from "@tome/core/engine";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { describe, expect, it } from "vitest";

const engines: readonly [string, () => DurableEngine | Promise<DurableEngine>][] = [
	["in-process", () => new InProcessEngine()],
	["replay", () => new ReplayTestEngine({ replayOnEveryStep: false })],
	["sqlite", () => openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 })],
];

describe.each(engines)("%s lexical cleanup", (_name, open) => {
	it("keeps an overlapping branch cancellable while cleanup awaits and nests", async () => {
		const engine = await open();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let root: WorkflowContext | undefined;
		let normalAborted = false;
		let protectedCalls = 0;
		engine.register({
			workflows: [
				{
					name: "scope",
					async run(ctx) {
						root = ctx;
						if (!ctx.withCleanup) throw new Error("Missing lexical cleanup");
						await Promise.all([
							ctx.withCleanup(async (scope) => {
								entered.resolve();
								await release.promise;
								expect(scope.signal.aborted).toBe(false);
								if (!scope.withCleanup) throw new Error("Missing nested lexical cleanup");
								await scope.withCleanup((inner) => inner.step("protected", "record", null));
							}),
							(async () => {
								await release.promise;
								try {
									await ctx.step("normal", "record", null);
								} catch {
									normalAborted = ctx.signal.aborted;
								}
							})(),
						]);
						return null;
					},
				},
			],
			activities: {
				record: async () => {
					protectedCalls++;
					return null;
				},
			},
		});
		try {
			await engine.startRun({ runId: "scope-1", workflow: "scope", input: null });
			await entered.promise;
			const cancel = engine.cancelRun("scope-1", "user cancellation");
			while (!root?.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1));
			release.resolve();
			await cancel;
			expect((await engine.waitForRun("scope-1")).status).toBe("cancelled");
			expect(normalAborted).toBe(true);
			expect(protectedCalls).toBe(1);
		} finally {
			release.resolve();
			await engine.close();
		}
	});

	it("aborts cleanup on infrastructure close and prevents its next activity", async () => {
		const engine = await open();
		const entered = Promise.withResolvers<void>();
		const aborted = Promise.withResolvers<void>();
		let calls = 0;
		engine.register({
			workflows: [
				{
					name: "close",
					async run(ctx) {
						if (!ctx.withCleanup) throw new Error("Missing lexical cleanup");
						await ctx.withCleanup(async (scope) => {
							entered.resolve();
							await new Promise<void>((resolve) =>
								scope.signal.addEventListener(
									"abort",
									() => {
										aborted.resolve();
										resolve();
									},
									{ once: true },
								),
							);
							await scope.step("after-close", "record", null);
						});
						return null;
					},
				},
			],
			activities: {
				record: async () => {
					calls++;
					return null;
				},
			},
		});
		await engine.startRun({ runId: "close-1", workflow: "close", input: null });
		await entered.promise;
		await engine.close();
		await aborted.promise;
		expect(calls).toBe(0);
	});
});
