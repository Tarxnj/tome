import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { joinChildren } from "@tome/agent/workflows";
import type { WorkflowDefinition } from "@tome/core/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

const payment: WorkflowDefinition<{ fail: boolean }, string> = {
	name: "join.payment",
	async run(wf, input) {
		try {
			await wf.step("charge", "charge", wf.runId);
			if (input.fail) throw new Error("declined");
			await wf.waitForSignal("confirm", [{ signal: "confirm", key: "confirm" }]);
			return "paid";
		} catch (error) {
			if (wf.signal.aborted) await wf.nonCancellable(() => wf.step("refund", "refund", wf.runId));
			throw error;
		}
	},
};
const checkout: WorkflowDefinition<{ fail: boolean }, readonly string[]> = {
	name: "join.checkout",
	async run(wf, input) {
		const children = await Promise.all(
			[false, input.fail].map((fail, index) =>
				wf.startChild(`payment:${index}`, {
					runId: `${wf.runId}:${index}`,
					workflow: payment.name,
					input: { fail },
				}),
			),
		);
		return (await joinChildren(wf, "payments", children, { policy: "failFast" })).map((outcome) => outcome.status);
	},
};

describe("structured workflow joins", () => {
	it("cancels and drains siblings after failure without changing independent work", async () => {
		const refunds: string[] = [];
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 5, concurrency: 4 });
		engine.register({
			workflows: [payment, checkout],
			activities: {
				charge: async () => null,
				refund: async (id: string) => {
					refunds.push(id);
					return null;
				},
			},
		});
		try {
			await engine.startRun({ runId: "independent", workflow: payment.name, input: { fail: false } });
			await engine.startRun({ runId: "checkout", workflow: checkout.name, input: { fail: true } });
			expect(await engine.waitForRun("checkout")).toEqual({ status: "completed", value: ["cancelled", "failed"] });
			expect(refunds).toEqual(["checkout:0"]);
			expect(await engine.getRun("independent")).toEqual({ status: "running" });
		} finally {
			await engine.close();
		}
	});

	it("reopens a join and drains owned children when the parent is cancelled", async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-structured-join-"));
		const path = join(directory, "engine.sqlite");
		const refunds: string[] = [];
		const checkoutWithBackground: typeof checkout = {
			...checkout,
			async run(wf, input) {
				await wf.startChild("background", {
					runId: "background",
					workflow: payment.name,
					input: { fail: false },
					parentClosePolicy: "abandon",
				});
				return checkout.run(wf, input);
			},
		};
		const open = async () => {
			const engine = await openNodeSqliteEngine(path, { pollIntervalMs: 5, concurrency: 4 });
			engine.register({
				workflows: [payment, checkoutWithBackground],
				activities: {
					charge: async () => null,
					refund: async (id: string) => {
						refunds.push(id);
						return null;
					},
				},
			});
			return engine;
		};
		let engine = await open();
		try {
			await engine.startRun({ runId: "checkout", workflow: checkout.name, input: { fail: false } });
			await expect.poll(async () => (await engine.getRunRecord("checkout:1"))?.status).toBe("suspended");
			await engine.close();
			engine = await open();
			await engine.cancelRun("checkout", "customer cancelled");
			expect((await engine.waitForRun("checkout")).status).toBe("cancelled");
			expect(refunds.sort()).toEqual(["checkout:0", "checkout:1"]);
			expect(await engine.getRun("background")).toEqual({ status: "running" });
			for (const id of ["checkout:0", "checkout:1"]) expect((await engine.getRun(id))?.status).toBe("cancelled");
		} finally {
			await engine.close();
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it("cancels and drains allSettled joins without duplicate drain step keys", async () => {
		const refunds: string[] = [];
		const allSettledCheckout: WorkflowDefinition<null, readonly string[]> = {
			name: "join.allSettled",
			async run(wf) {
				const children = await Promise.all(
					[0, 1].map((index) =>
						wf.startChild(`payment:${index}`, {
							runId: `${wf.runId}:${index}`,
							workflow: payment.name,
							input: { fail: false },
						}),
					),
				);
				return (await joinChildren(wf, "payments", children)).map((outcome) => outcome.status);
			},
		};
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 5, concurrency: 4 });
		engine.register({
			workflows: [payment, allSettledCheckout],
			activities: {
				charge: async () => null,
				refund: async (id: string) => {
					refunds.push(id);
					return null;
				},
			},
		});
		try {
			await engine.startRun({ runId: "settled-group", workflow: allSettledCheckout.name, input: null });
			await expect.poll(async () => (await engine.getRunRecord("settled-group:1"))?.status).toBe("suspended");
			await engine.cancelRun("settled-group", "stop group");
			expect(await engine.waitForRun("settled-group")).toEqual({ status: "cancelled", reason: "stop group" });
			expect(refunds.sort()).toEqual(["settled-group:0", "settled-group:1"]);
		} finally {
			await engine.close();
		}
	});
});

it("supports legacy custom engines without waitForAnyChild in fail-fast and cancelled joins", async () => {
	const { InProcessEngine } = await import("@tome/agent/engine");
	for (const fail of [true, false]) {
		const refunds: string[] = [];
		const charged: string[] = [];
		const engine = new InProcessEngine();
		const legacyCheckout: WorkflowDefinition<{ fail: boolean }, readonly string[]> = {
			...checkout,
			async run(wf, input) {
				const { waitForAnyChild: _wait, ...partial } = wf;
				return checkout.run(partial, input);
			},
		};
		engine.register({
			workflows: [payment, legacyCheckout],
			activities: {
				charge: async (id: string) => {
					charged.push(id);
					return null;
				},
				refund: async (id: string) => {
					refunds.push(id);
					return null;
				},
			},
		});
		try {
			await engine.startRun({ runId: "checkout", workflow: checkout.name, input: { fail } });
			if (!fail) {
				await expect.poll(() => charged).toHaveLength(2);
				await engine.cancelRun("checkout", "cancel legacy group");
			}
			const result = await engine.waitForRun("checkout");
			if (fail) {
				expect(result).toEqual({ status: "completed", value: ["cancelled", "failed"] });
				expect(refunds).toEqual(["checkout:0"]);
			} else {
				expect(result.status).toBe("cancelled");
				expect(refunds.sort()).toEqual(["checkout:0", "checkout:1"]);
			}
			for (const id of ["checkout:0", "checkout:1"]) expect((await engine.getRun(id))?.status).not.toBe("running");
		} finally {
			await engine.close();
		}
	}
});
