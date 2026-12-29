import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorkflowDefinition } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

it.each(["receipt", "wake"])("retries a skipped signal %s after storage recovers", async (part) => {
	const directory = await mkdtemp(join(tmpdir(), "tome-signal-acceptance-"));
	const path = join(directory, "workflow.sqlite");
	let db = await openNodeSqliteDatabase(path);
	const options = { prefix: "acceptance_", hostTimers: false, ownsDb: true } as const;
	let engine = await SqliteDurableEngine.open(db, options);
	const signal = { runId: "run", signal: "ready", key: "answer", payload: true };
	const workflow: WorkflowDefinition = {
		name: "approval",
		async run(wf) {
			const first = await wf.waitForSignal("first", [{ signal: "ready", key: "answer" }]);
			await wf.waitForSignal("finish", [{ signal: "finish", key: "answer" }]);
			return first;
		},
	};
	try {
		engine.register({ workflows: [workflow], activities: {} });
		await engine.startRun({ runId: "run", workflow: "approval", input: null });
		await engine.drive();
		const before = await engine.getRunRecord("run");
		expect(before?.status).toBe("suspended");
		const write = part === "receipt" ? "INSERT ON acceptance_signals" : "UPDATE ON acceptance_runs";
		await db.exec(`CREATE TRIGGER refuse BEFORE ${write} BEGIN SELECT RAISE(IGNORE); END`);
		await expect(engine.sendSignal(signal)).rejects.toThrow(/signal/i);
		expect(await db.all("SELECT * FROM acceptance_signals")).toEqual([]);
		expect(await engine.getRunRecord("run")).toEqual(before);
		await db.exec("DROP TRIGGER refuse");
		expect(await engine.sendSignal(signal)).toBe("delivered");
		await engine.close();
		db = await openNodeSqliteDatabase(path);
		engine = await SqliteDurableEngine.open(db, options);
		engine.register({ workflows: [workflow], activities: {} });
		expect(await engine.sendSignal({ ...signal, payload: false })).toBe("duplicate");
		await engine.drive();
		expect((await engine.getRunRecord("run"))?.status).toBe("suspended");
		expect(await engine.sendSignal({ ...signal, payload: false })).toBe("duplicate");
		expect(await db.get("SELECT consumed, payload_json FROM acceptance_signals")).toEqual({
			consumed: 1,
			payload_json: "true",
		});
		expect(await engine.sendSignal({ ...signal, signal: "finish" })).toBe("delivered");
		await engine.drive();
		expect(await engine.getRun("run")).toEqual({
			status: "completed",
			value: { kind: "signal", signal: "ready", key: "answer", value: true },
		});
	} finally {
		await engine.close();
		await rm(directory, { recursive: true, force: true });
	}
});

it.each([
	["deadline", "INSERT ON tome_engine_signal_waits"],
	["consumption", "UPDATE ON tome_engine_signals"],
	["checkpoint", "INSERT ON tome_engine_journal WHEN NEW.kind='signal'"],
])("retries an unsaved signal %s without reusing an answer", async (_, write) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	let repair: Promise<void> | undefined;
	const worker = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		ownsDb: true,
		pollIntervalMs: 10,
		onError(error) {
			errors.push(error);
			repair ??= db.exec("DROP TRIGGER refuse");
		},
	});
	const targets = [{ signal: "answer", key: "one" }];
	try {
		worker.register({
			workflows: [
				{
					name: "read",
					async run(wf) {
						const first = await wf.waitForSignal("first", targets, { deadlineMs: 4_000_000_000_000 });
						const second = await wf.waitForSignal("second", targets).catch((error: unknown) => {
							if (error instanceof RangeError) return "consumed";
							throw error;
						});
						return { first, second };
					},
				},
			],
			activities: {},
		});
		await db.exec(`CREATE TRIGGER refuse BEFORE ${write} BEGIN SELECT RAISE(IGNORE); END`);
		await worker.startRun({ runId: "read", workflow: "read", input: null });
		await worker.drive({ signal: AbortSignal.timeout(3000) });
		await worker.sendSignal({ runId: "read", signal: "answer", key: "one", payload: 42 });
		await worker.drive({ signal: AbortSignal.timeout(3000) });
		await repair;
		expect(await worker.getRun("read")).toEqual({
			status: "completed",
			value: { first: { kind: "signal", signal: "answer", key: "one", value: 42 }, second: "consumed" },
		});
		expect(await worker.getRunHistory("read")).toMatchObject([{ kind: "signal", value: { value: 42 } }]);
		expect(errors).toHaveLength(1);
	} finally {
		await worker.close();
	}
});
