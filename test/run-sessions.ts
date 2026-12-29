import type { WorkflowDefinition } from "@tome/core/engine";
import { expect, it } from "vitest";
import type { OpenSqlWorker } from "./sql-worker-recovery.ts";

const run = (runId: string, workflow = "value") => ({ runId, workflow, input: runId });
const value: WorkflowDefinition = {
	name: "value",
	async run(_ctx, input) {
		return input;
	},
};
const definitions = { workflows: [value], activities: {} };
const queue = { worker: false, pollIntervalMs: 15 };
const active = { pollIntervalMs: 15 };

export function runSessionCases(withDb: (fn: (open: OpenSqlWorker) => Promise<void>) => Promise<void>) {
	it("replaces only the named run session and rejects stale starts from another client", () =>
		withDb(async (open) => {
			const first = await open(queue);
			const second = await open(queue);
			try {
				for (const engine of [first, second]) engine.register(definitions);
				for (const name of ["", " ", "a\0b", "a".repeat(257), "\ud800"])
					await expect(first.openRunSession(name)).rejects.toThrow(/session name/i);
				const old = await first.openRunSession("sidebar");
				const other = await first.openRunSession("search");
				await first.startRun(run("durable"));
				expect(await old.startRun(run("durable"))).toEqual({ runId: "durable", created: false });
				await other.startRun(run("search"));
				expect(await old.startRun(run("preview"))).toEqual({ runId: "preview", created: true });
				expect(await old.startRun(run("preview"))).toMatchObject({ created: false });
				const current = await second.openRunSession("sidebar");
				expect(await first.getRun("preview")).toEqual({ status: "cancelled", reason: "Run session replaced" });
				await expect(old.startRun(run("late"))).rejects.toThrow(/session/i);
				expect(await second.getRun("late")).toBeUndefined();
				await current.startRun(run("current"));
				expect(await second.listRunRecords()).toContainEqual(
					expect.objectContaining({ runId: "current", sessionName: "sidebar" }),
				);
				expect(await second.getRunRecord("current")).toMatchObject({ status: "queued", sessionName: "sidebar" });
				await old.close();
				expect(await second.getRun("current")).toEqual({ status: "running" });
				await current.close();
				await current.close();
				expect(await second.requeueFailedRun("preview")).toBe(true);
				expect(await second.getRunRecord("preview")).not.toHaveProperty("sessionName");
				const fresh = await first.openRunSession("sidebar");
				await fresh.close();
				expect(await first.getRun("preview")).toEqual({ status: "running" });
				expect(await second.getRun("current")).toEqual({ status: "cancelled", reason: "Run session closed" });
				await expect(current.startRun(run("after-close"))).rejects.toThrow(/session/i);
				for (const id of ["search", "durable"]) expect(await second.getRun(id)).toEqual({ status: "running" });
			} finally {
				await first.close();
				await second.close();
			}
		}));

	it("cancels a suspended run session and its owned children before restarting workers", () =>
		withDb(async (open) => {
			const parked: WorkflowDefinition = {
				name: "parked",
				async run(ctx) {
					await ctx.waitForSignal("wait", [{ signal: "resume", key: "input" }]);
					return "sent";
				},
			};
			const root: WorkflowDefinition = {
				name: "root",
				async run(ctx) {
					await ctx.startChild("owned", run("owned", "parked"));
					await ctx.startChild("background", { ...run("background", "parked"), parentClosePolicy: "abandon" });
					await ctx.waitForSignal("wait", [{ signal: "resume", key: "input" }]);
					return "sent";
				},
			};
			const defs = { workflows: [parked, root], activities: {} };
			const first = await open(active);
			const session = await first.openRunSession("volatile");
			try {
				first.register(defs);
				await session.startRun(run("parent", "root"));
				for (const id of ["parent", "owned", "background"])
					await expect
						.poll(() => first.getRunRecord(id), { timeout: 5000 })
						.toMatchObject({ status: "suspended" });
			} finally {
				await first.close();
			}
			await expect(session.startRun(run("too-late"))).rejects.toThrow(/closed/i);
			const next = await open(active);
			try {
				await next.openRunSession("volatile");
				for (const id of ["parent", "owned"])
					expect(await next.getRunRecord(id)).toMatchObject({
						cancelRequested: true,
					});
				next.register(defs);
				for (const id of ["parent", "owned"])
					expect(await next.waitForRun(id, AbortSignal.timeout(5000))).toEqual({
						status: "cancelled",
						reason: "Run session replaced",
					});
				await next.sendSignal({ runId: "background", key: "input", signal: "resume", payload: null });
				expect(await next.waitForRun("background", AbortSignal.timeout(5000))).toEqual({
					status: "completed",
					value: "sent",
				});
			} finally {
				await next.close();
			}
		}));

	it("rolls back a run session handover if terminal work cannot commit", () =>
		withDb(async (open) => {
			let fail = true;
			const engine = await open({
				...queue,
				terminalParticipants: [
					{
						beforeTerminal() {
							if (fail) throw new Error("unavailable");
						},
					},
				],
			});
			try {
				engine.register(definitions);
				const session = await engine.openRunSession("local");
				await session.startRun(run("one"));
				await expect(engine.openRunSession("local")).rejects.toThrow("unavailable");
				await session.startRun(run("two"));
				expect(await engine.getRun("one")).toEqual({ status: "running" });
				fail = false;
				await session.close();
				for (const id of ["one", "two"]) expect(await engine.getRun(id)).toMatchObject({ status: "cancelled" });
			} finally {
				await engine.close();
			}
			await expect(engine.openRunSession("invalid")).rejects.toThrow(/closed/i);
		}));
}
