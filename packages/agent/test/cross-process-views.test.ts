import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

describe("Cross-process live conversation views", () => {
	it("refreshes watchView automatically when another SQLite writer commits entries and state", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-xproc-view-"));
		const dbPath = join(dir, "shared.sqlite");
		try {
			const readerStore = await openNodeSqliteStore(dbPath);
			const readerEngine = await openNodeSqliteEngine(dbPath, { worker: false, pollIntervalMs: 25 });
			const readerRuntime = createRuntime({
				models: createModels(),
				store: readerStore,
				engine: readerEngine,
				ownsStore: true,
				ownsEngine: true,
			});
			const writerStore = await openNodeSqliteStore(dbPath);
			try {
				const conv = await readerRuntime.createConversation();
				const watch = await conv.watchView({ namespaces: ["status"], pollIntervalMs: 15 });
				const seen: Array<{ readonly entries: number; readonly status: unknown }> = [
					{ entries: watch.value.entries.length, status: watch.value.state.status },
				];
				watch.start(async (call) => {
					if (call.kind === "value") {
						seen.push({ entries: call.value.entries.length, status: call.value.state.status });
					}
				});

				await writerStore.transaction(async ({ store }) => {
					await store.appendEntries(conv.id, [{ kind: "tome.user", data: "from-other-writer" }]);
					await store.putState(conv.id, "status", "updated");
				});

				await expect.poll(() => seen.at(-1), { timeout: 10_000 }).toEqual({ entries: 1, status: "updated" });

				await watch.stop();
			} finally {
				await writerStore.close();
				await readerRuntime.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("refreshes watchView when a separate OS child process writes to the shared SQLite file", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-xproc-os-"));
		const dbPath = join(dir, "shared.sqlite");
		try {
			const store = await openNodeSqliteStore(dbPath);
			const runtime = createRuntime({
				models: createModels(),
				store,
				ownsStore: true,
			});
			try {
				const conv = await runtime.createConversation();
				const watch = await conv.watchView({ namespaces: ["worker"], pollIntervalMs: 15 });
				let latestStatus: unknown;
				watch.start(async (call) => {
					if (call.kind === "value") {
						latestStatus = call.value.state.worker;
					}
				});

				const script = `
					import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
					const store = await openNodeSqliteStore(process.argv[1]);
					const id = Number(process.argv[2]);
					await store.putState(id, "worker", "committed-by-child");
					await store.close();
				`;
				await new Promise<void>((resolve, reject) => {
					const child = spawn(
						process.execPath,
						["--input-type=module", "-e", script, "--", dbPath, String(conv.id)],
						{
							cwd: process.cwd(),
							stdio: ["ignore", "pipe", "pipe"],
						},
					);
					let stderr = "";
					child.stderr.on("data", (chunk: Buffer) => {
						stderr += chunk.toString("utf8");
					});
					child.once("error", reject);
					child.once("close", (code) => {
						if (code === 0) resolve();
						else reject(new Error(`Child writer exited ${code}: ${stderr}`));
					});
				});

				await expect.poll(() => latestStatus, { timeout: 10_000 }).toBe("committed-by-child");
				await watch.stop();
			} finally {
				await runtime.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("supports disabling polling with pollIntervalMs: 0 while keeping local updates", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-xproc-nopoll-"));
		const dbPath = join(dir, "shared.sqlite");
		try {
			const store = await openNodeSqliteStore(dbPath);
			const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
			try {
				const conv = await runtime.createConversation();
				const watch = await conv.watchView({ namespaces: ["local"], pollIntervalMs: 0 });
				let latest: unknown;
				watch.start(async (call) => {
					if (call.kind === "value") {
						latest = call.value.state.local;
					}
				});
				await conv.putState("local", "hello");
				await expect.poll(() => latest).toBe("hello");
				await watch.stop();
			} finally {
				await runtime.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
