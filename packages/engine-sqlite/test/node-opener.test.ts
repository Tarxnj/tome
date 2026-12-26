import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { type NodeSqliteEngineOptions, openNodeSqliteEngine } from "../src/node.ts";

for (const options of [
	{ mode: "read-only", readOnly: false },
	{ mode: "read-write", readOnly: true },
] as const)
	it(`rejects contradictory ${options.mode} / readOnly=${options.readOnly} before opening SQLite`, async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-engine-mode-"));
		const path = join(directory, "missing.sqlite");
		try {
			await expect(openNodeSqliteEngine(path, options)).rejects.toThrow(/conflicting.*mode.*readOnly/i);
			expect(existsSync(path)).toBe(false);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});

it("readOnly alone opens a physical reader and cannot create a missing database", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-engine-reader-"));
	const path = join(directory, "missing.sqlite");
	try {
		await expect(openNodeSqliteEngine(path, { readOnly: true })).rejects.toThrow();
		expect(existsSync(path)).toBe(false);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

for (const options of [
	{ readOnly: true },
	{ mode: "read-only" },
	{ mode: "read-only", readOnly: true },
] satisfies readonly NodeSqliteEngineOptions[])
	it(`opens existing execution state read-only with ${JSON.stringify(options)}`, async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-engine-reader-"));
		const path = join(directory, "engine.sqlite");
		try {
			const writer = await openNodeSqliteEngine(path, { worker: false });
			writer.register({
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
			await writer.startRun({ runId: "accepted", workflow: "job", input: null });
			await writer.close();
			const reader = await openNodeSqliteEngine(path, options);
			try {
				expect((await reader.getRunRecord("accepted"))?.status).toBe("queued");
				await expect(reader.startRun({ runId: "rejected", workflow: "job", input: null })).rejects.toThrow(
					"read-only",
				);
			} finally {
				await reader.close();
			}
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});

it("reports a secondary close failure without replacing the original setup error", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const failure = new Error("cannot create schema");
	const opening = vi.spyOn(SqliteDurableEngine, "open").mockImplementationOnce(async (db) => {
		await db.close();
		vi.spyOn(db, "close").mockRejectedValueOnce(new Error("cleanup"));
		throw failure;
	});
	try {
		await expect(openNodeSqliteEngine(":memory:")).rejects.toBe(failure);
		expect(warning).toHaveBeenCalledWith("Failed to close SQLite after setup failed.");
	} finally {
		opening.mockRestore();
		warning.mockRestore();
	}
});
