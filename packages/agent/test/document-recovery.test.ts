import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it, expect } from "vitest";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";

it("recovers immediate writes and flushed checkpoints after SIGKILL, losing only opted-in pending progress", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-document-"));
	try {
		const file = join(directory, "state.sqlite");
		const path = fileURLToPath(new URL("./fixtures/document-crash-worker.ts", import.meta.url));
		const result = spawnSync(process.execPath, [path, file], { encoding: "utf8", timeout: 15000 });
		assertWorkerCrash(result.status, result.signal, result.stderr);
		const store = await openNodeSqliteStore(file);
		try {
			const records = await store.documents.scan({});
			expect(Object.fromEntries(records.map((entry) => [entry.identity.name, entry.value]))).toMatchObject({
				progress: "checkpoint",
				decision: "finished",
			});
		} finally {
			await store.close();
		}
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
