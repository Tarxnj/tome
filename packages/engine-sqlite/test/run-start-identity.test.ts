import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

it("deduplicates an accepted run after reopen before its workflow definition is registered", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-start-identity-"));
	const path = join(directory, "engine.sqlite");
	const options = { runId: "accepted", workflow: "job", input: null };
	let engine = await openNodeSqliteEngine(path, { worker: false });
	try {
		engine.register({
			workflows: [
				{
					name: "job",
					async run() {
						return "done";
					},
				},
			],
			activities: {},
		});
		expect(await engine.startRun(options)).toEqual({ runId: "accepted", created: true });
		await engine.close();
		engine = await openNodeSqliteEngine(path, { worker: false });
		expect(await engine.startRun(options)).toEqual({ runId: "accepted", created: false });
		await expect(engine.startRun({ ...options, runId: "unregistered" })).rejects.toThrow("Unknown workflow: job");
		expect(await engine.getRun("unregistered")).toBeUndefined();
		expect((await engine.getRunRecord("accepted"))?.status).toBe("queued");
	} finally {
		await engine.close();
		rmSync(directory, { recursive: true, force: true });
	}
});
