import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { PassThrough, type Readable } from "node:stream";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AssistantEntry, conversationId, createRuntime, submissionId, ToolResultEntry } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";

const workerScript = fileURLToPath(new URL("./fixtures/crash-worker.ts", import.meta.url));

function readMarkers(output: Readable, getStderr: () => string) {
	let stdout = "";
	output.setEncoding("utf8").on("data", (chunk: string) => {
		stdout += chunk;
	});
	return (prefix: string, timeoutMs = 15_000) =>
		new Promise<string>((resolve, reject) => {
			const check = () => {
				const line = stdout
					.split("\n")
					.slice(0, -1)
					.find((entry) => entry.startsWith(prefix));
				if (!line) return;
				clearTimeout(timer);
				output.off("data", check);
				resolve(line.trim());
			};
			const timer = setTimeout(() => {
				output.off("data", check);
				reject(new Error(`Timed out waiting for "${prefix}". stdout=${stdout} stderr=${getStderr()}`));
			}, timeoutMs);
			output.on("data", check);
			check();
		});
}

function spawnWorker(args: string[]) {
	const child = spawn(process.execPath, ["--conditions=source", workerScript, ...args], {
		stdio: ["ignore", "pipe", "pipe"],
	});
	let stderr = "";
	child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
		stderr += chunk;
	});
	const waitForLine = readMarkers(child.stdout, () => stderr);
	const closed = new Promise<number | null>((resolve, reject) => {
		child.once("error", reject);
		child.once("close", (code) => resolve(code));
	});
	return { child, waitForLine, waitExit: () => closed, getStderr: () => stderr };
}

it("waits for complete worker markers across stdout chunks", async () => {
	const output = new PassThrough();
	const waitForLine = readMarkers(output, () => "");
	const pending = waitForLine("STARTED:");
	output.write("STAR");
	output.write("TED:4");
	const buffered = waitForLine("STARTED:");
	output.end("2:run-44\nIN_TOOL\n");
	await expect(Promise.all([pending, buffered])).resolves.toEqual(["STARTED:42:run-44", "STARTED:42:run-44"]);
	await expect(waitForLine("IN_TOOL")).resolves.toBe("IN_TOOL");
});

describe("Real OS SIGKILL crash recovery (SqliteDurableEngine + SqliteConversationStore)", () => {
	it("drops queued work from the previous run session after a process exit and runs the durable job", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-session-"));
		const path = join(dir, "work.sqlite");
		const worker = spawnWorker(["session-queue", path, "unused"]);
		try {
			await worker.waitExit();
			assertWorkerCrash(worker.child.exitCode, worker.child.signalCode, worker.getStderr());
			const engine = await openNodeSqliteEngine(path, { pollIntervalMs: 10 });
			try {
				await engine.openRunSession("screen");
				const calls: unknown[] = [];
				engine.register({
					workflows: [
						{
							name: "work",
							async run(_ctx, input) {
								calls.push(input);
								return input;
							},
						},
					],
					activities: {},
				});
				const deadline = AbortSignal.timeout(5000);
				expect(await engine.waitForRun("preview", deadline)).toEqual({
					status: "cancelled",
					reason: "Run session replaced",
				});
				expect(await engine.waitForRun("publish", deadline)).toEqual({ status: "completed", value: "publish" });
				expect(calls).toEqual(["publish"]);
			} finally {
				await engine.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("dispatches an admitted input on restart and deduplicates redelivery across workers", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-sigkill-dispatch-"));
		const database = join(dir, "agent.sqlite");
		const accepted = join(dir, "accepted");
		const worker = spawnWorker(["start-admitted", database, accepted]);
		try {
			await worker.waitExit();
			assertWorkerCrash(worker.child.exitCode, worker.child.signalCode, worker.getStderr());
			const id = conversationId(Number(readFileSync(accepted, "utf8")));
			const provider = fauxProvider();
			const models = createModels();
			models.setProvider(provider.provider);
			provider.setResponses([fauxAssistantMessage("Delivered once")]);
			const open = async () =>
				createRuntime({
					models,
					store: await openNodeSqliteStore(database),
					engine: await openNodeSqliteEngine(database, { pollIntervalMs: 10 }),
					ownsStore: true,
					ownsEngine: true,
				});
			const first = await open();
			try {
				const second = await open();
				try {
					// Reading the store directly proves startup dispatched without a client retry.
					await expect
						.poll(async () =>
							(await first.store.scanEntries({ conversationId: id }, 5)).items.some(AssistantEntry.is),
						)
						.toBe(true);
					const conversation = await second.openConversation(id);
					expect(conversation).toBeDefined();
					assertPresent(conversation);
					const answer = await conversation.prompt("Redelivery", { requestId: "delivery-42" });
					expect(answer.submission.status).toBe("done");
					expect(answer.answer?.content).toEqual([{ type: "text", text: "Delivered once" }]);
					expect(provider.state.callCount).toBe(1);
					expect(
						(await conversation.entries({}, 5)).items.filter((entry) => entry.kind === "tome.user"),
					).toHaveLength(1);
				} finally {
					await second.close();
				}
			} finally {
				await first.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("dispatches an accepted successor when its parent lease fails after runtime startup", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-sigkill-handoff-"));
		const database = join(dir, "agent.sqlite");
		const receipt = join(dir, "queued");
		const worker = spawnWorker(["start-handoff", database, receipt]);
		try {
			await worker.waitExit();
			assertWorkerCrash(worker.child.exitCode, worker.child.signalCode, worker.getStderr());
			const queued = submissionId(Number(readFileSync(receipt, "utf8")));
			const store = await openNodeSqliteStore(database);
			const engine = await openNodeSqliteEngine(database, { maxReclaims: 0, pollIntervalMs: 10 });
			const getRun = vi.spyOn(engine, "getRun");
			const provider = fauxProvider();
			const models = createModels();
			models.setProvider(provider.provider);
			provider.setResponses([fauxAssistantMessage("Second answer")]);
			const runtime = createRuntime({
				models,
				store,
				engine,
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 10,
			});
			try {
				const record = await store.getSubmission(queued);
				const active = record && (await store.getActiveRun(record.conversationId));
				if (typeof active?.pendingDispatch !== "object") throw new Error("Missing pending conversation handoff");
				const parent = active.pendingDispatch.parentRunId;
				await expect.poll(() => getRun.mock.calls.some(([id]) => id === parent)).toBe(true);
				await engine.recover({ forceReclaimAll: true });
				await expect.poll(async () => (await store.getSubmission(queued))?.status).toBe("done");
				expect(await engine.getRun(parent)).toMatchObject({ status: "failed", error: { code: "RESTART_LIMIT" } });
				expect(provider.state.callCount).toBe(1);
			} finally {
				await runtime.close();
			}
		} finally {
			worker.child.kill();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("resumes a parked agent after SIGKILL with zero duplicate unsafe tool side effects or entries", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-sigkill-park-"));
		const dbPath = join(dir, "tome.sqlite");
		const effectLog = join(dir, "effects.log");
		writeFileSync(effectLog, "");

		try {
			const w1 = spawnWorker(["start-parked", dbPath, effectLog]);
			const parkedLine = await w1.waitForLine("PARKED:");
			const [, convIdStr, ...runIdParts] = parkedLine.split(":");
			const runId = runIdParts.join(":");
			w1.child.kill("SIGKILL");
			await w1.waitExit();

			const w2 = spawnWorker(["resume-parked", dbPath, effectLog, expectPresent(convIdStr), runId]);
			const resumedLine = await w2.waitForLine("RESUMED:");
			expect(await w2.waitExit()).toBe(0);
			expect(resumedLine).toContain("RESUMED:");

			const effects = readFileSync(effectLog, "utf8").trim().split("\n").filter(Boolean);
			expect(effects).toEqual(["charge:99"]);

			const store = await openNodeSqliteStore(dbPath);
			try {
				const entries = (await store.scanEntries({ conversationId: Number(convIdStr) as never }, 100)).items;
				const assistants = entries.filter(AssistantEntry.is);
				const toolResults = entries.filter(ToolResultEntry.is);
				expect(assistants).toHaveLength(3);
				expect(toolResults).toHaveLength(2);
				const finalText = assistants.at(-1)?.model?.[0];
				expect(finalText?.role === "assistant" && finalText.content).toEqual([
					{ type: "text", text: "Order ord-1 finalized after restart." },
				]);
			} finally {
				await store.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("reclaims an expired lease after SIGKILL mid-tool and finishes without re-calling the prior LLM turn", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-sigkill-inflight-"));
		const dbPath = join(dir, "tome.sqlite");
		const effectLog = join(dir, "effects.log");
		writeFileSync(effectLog, "");

		try {
			const w1 = spawnWorker(["start-inflight", dbPath, effectLog]);
			const startedLine = await w1.waitForLine("STARTED:");
			const [, convIdStr, ...runIdParts] = startedLine.split(":");
			const runId = runIdParts.join(":");
			await w1.waitForLine("IN_TOOL");
			w1.child.kill("SIGKILL");
			await w1.waitExit();

			const w2 = spawnWorker(["resume-inflight", dbPath, effectLog, expectPresent(convIdStr), runId]);
			const resumedLine = await w2.waitForLine("RESUMED:");
			expect(await w2.waitExit()).toBe(0);
			const parsed = JSON.parse(resumedLine.slice("RESUMED:".length)) as { count: number; callCount: number };
			expect(parsed.callCount).toBe(1);

			const store = await openNodeSqliteStore(dbPath);
			try {
				const entries = (await store.scanEntries({ conversationId: Number(convIdStr) as never }, 100)).items;
				const assistants = entries.filter(AssistantEntry.is);
				const toolResults = entries.filter(ToolResultEntry.is);
				expect(assistants).toHaveLength(2);
				expect(toolResults).toHaveLength(1);
				expect(assistants.at(-1)?.model?.[0]).toMatchObject({
					role: "assistant",
					content: [{ type: "text", text: "Report q4 delivered after SIGKILL." }],
				});
			} finally {
				await store.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
