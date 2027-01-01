import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRegistry, createRuntime, defineExtension } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

describe("Cross-process live conversation views", () => {
	it("opens both SQLite readers together without registering workers or repairing pending work", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-runtime-reader-"));
		const path = join(dir, "shared.sqlite");
		const models = createModels();
		const store = await openNodeSqliteStore(path);
		const engine = await openNodeSqliteEngine(path, { worker: false });
		const writer = createRuntime({ models, store, engine, ownsStore: true, ownsEngine: true });
		try {
			const original = await writer.createConversation();
			const accepted = await original.submit({ type: "input", content: "An unfinished job" });
			const waiting = await accepted.status();
			const readonlyStore = await openNodeSqliteStore(path, { mode: "read-only" });
			const readonlyEngine = await openNodeSqliteEngine(path, {
				mode: "read-only",
				worker: true,
				pollIntervalMs: 10,
			});
			const registry = createRegistry();
			const warnings: unknown[] = [];
			try {
				const reader = createRuntime({
					models,
					store: readonlyStore,
					engine: readonlyEngine,
					registry,
					onReport: (error) => warnings.push(error),
				});
				try {
					const chat = await reader.openConversation(original.id);
					if (!chat) throw Error("Missing conversation");
					expect((await reader.listConversations()).items).toHaveLength(1);
					const observation = await chat.watchView({ pollIntervalMs: 10 });
					observation.start(async () => {});
					expect(observation.value.activeRun?.runId).toBe(accepted.runId);
					const handle = await reader.submission(accepted.id);
					expect(await handle?.status()).toEqual(waiting);
					registry.install(defineExtension({ name: "late" }));
					await expect(reader.createConversation()).rejects.toThrow(/read-only/);
					await expect(reader.startWorkflow("late", null)).rejects.toThrow(/read-only/);
					await expect(reader.sendSignal("unknown", "resume", "go", null)).rejects.toThrow(/read-only/);
					await expect(chat.submit({ type: "input", content: "not accepted" })).rejects.toThrow(/read-only/);
					await expect(chat.abort()).rejects.toThrow(/read-only/);
					await expect(chat.compact()).rejects.toThrow(/read-only/);
					await expect(chat.waitForIdle()).rejects.toThrow(/read-only/);
					await expect(chat.putState("test", "value")).rejects.toThrow(/read-only/);
					await expect(handle?.abort()).rejects.toThrow(/read-only/);
					await original.putState("test", "updated");
					await expect.poll(() => chat.getState("test")).toBe("updated");
					expect(warnings).toEqual([]);
				} finally {
					await reader.close();
				}
				expect(await accepted.status()).toEqual(waiting);
				expect(() => createRuntime({ models, engine, store: readonlyStore })).toThrow(/read-only/);
				expect(() => createRuntime({ models, engine: readonlyEngine, store })).toThrow(/read-only/);
			} finally {
				await readonlyStore.close();
				await readonlyEngine.close();
			}
		} finally {
			await writer.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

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
