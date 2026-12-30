import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

it("runs an activity child in its own partition only while the parent is waiting", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-partitions-"));
	const path = join(directory, "engine.sqlite");
	const attach = Promise.withResolvers<void>();
	const starts: number[] = [];
	const open = async (value: number) => {
		const engine = await openNodeSqliteEngine(path, {
			concurrency: 1,
			pollIntervalMs: 10,
			workerPartition: { field: "session", value },
		});
		engine.register({
			workflows: [
				{ name: "owner", run: (wf) => wf.step("launch", "launch", null) },
				{
					name: "child",
					async run(wf) {
						await wf.step("begin", "begin", null);
						await wf.waitForSignal("wait", [{ signal: "done", key: "task" }]);
						return value;
					},
				},
			],
			activities: {
				async begin() {
					starts.push(value);
					return null;
				},
				async launch(_, activity) {
					if (!activity.startChild) throw new Error("Activity children unavailable");
					const child = await activity.startChild("task", {
						runId: "child",
						workflow: "child",
						input: { session: 2 },
					});
					await attach.promise;
					return child.result();
				},
			},
		});
		return engine;
	};
	let owner = await open(1);
	const other = await open(2);
	try {
		await owner.startRun({ runId: "owner", workflow: "owner", input: { session: 1 } });
		await expect.poll(() => other.getRunRecord("child")).toMatchObject({ status: "queued" });
		await other.drive();
		expect((await other.getRunRecord("child"))?.status).toBe("queued");
		attach.resolve();
		await expect.poll(() => other.getRunRecord("child")).toMatchObject({ status: "suspended" });
		await owner.close();
		await other.sendSignal({ runId: "child", signal: "done", key: "task", payload: true });
		await other.drive();
		expect((await other.getRunRecord("child"))?.status).toBe("queued");
		owner = await open(1);
		expect(await owner.waitForRun("owner", AbortSignal.timeout(2000))).toEqual({
			status: "completed",
			value: { status: "completed", value: 2 },
		});
		expect(starts).toEqual([2]);
	} finally {
		attach.resolve();
		await owner.close();
		await other.close();
		await rm(directory, { recursive: true, force: true });
	}
});
