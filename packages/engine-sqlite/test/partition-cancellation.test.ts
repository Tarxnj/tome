import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

it("acknowledges a local cancellation while a child awaits cleanup in an offline partition", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const open = async (value: number) => {
		const engine = await SqliteDurableEngine.open(db, {
			pollIntervalMs: 10,
			workerPartition: { field: "session", value },
		});
		engine.register({
			workflows: [
				{
					name: "owner",
					async run(wf) {
						await wf.startChild("task", { runId: "child", workflow: "child", input: { session: 2 } });
						return "tentative";
					},
				},
				{ name: "child", run: (wf) => wf.waitForSignal("wait", [{ signal: "done", key: "task" }]) },
			],
			activities: {},
		});
		return engine;
	};
	const owner = await open(1);
	let other = await open(2);
	try {
		await owner.startRun({ runId: "owner", workflow: "owner", input: { session: 1 } });
		await expect.poll(() => owner.getRunRecord("child")).toMatchObject({ status: "suspended" });
		await expect.poll(() => owner.getRunRecord("owner")).toMatchObject({ status: "completing" });
		await other.close();
		let accepted: string | undefined;
		const cancellation = owner.cancelRun("owner", "stop").then((result) => {
			accepted = result;
		});
		try {
			await expect.poll(() => accepted).toBe("cancelled");
			expect((await owner.getRunRecord("owner"))?.status).toBe("completing");
			expect((await owner.getRunRecord("child"))?.status).toBe("queued");
		} finally {
			other = await open(2);
			await cancellation;
		}
		expect(await owner.waitForRun("owner", AbortSignal.timeout(2000))).toEqual({
			status: "cancelled",
			reason: "stop",
		});
		expect(await owner.getRun("child")).toEqual({ status: "cancelled", reason: "stop" });
	} finally {
		await other.close();
		await owner.close();
		await db.close();
	}
});
