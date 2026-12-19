import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ActivityContext } from "@tome/agent/engine";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

const worker = fileURLToPath(new URL("./fixtures/tool-restart-worker.ts", import.meta.url));

function start(mode: string, directory: string, limit = 2) {
	const child = spawn(process.execPath, ["--conditions=source", worker, mode, directory, String(limit)], {
		stdio: ["ignore", "pipe", "pipe"],
	});
	let output = "",
		errors = "";
	const event = Promise.withResolvers<string>();
	child.stdout.on("data", (chunk: Buffer) => {
		output += chunk.toString();
		const line = output.split("\n").find((value) => value === "READY" || value.startsWith("DONE:"));
		if (line) event.resolve(line);
	});
	child.stderr.on("data", (chunk: Buffer) => {
		errors += chunk.toString();
	});
	const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
		child.once("exit", (code, signal) => {
			resolve({ code, signal });
			event.reject(new Error(`Worker exited before readiness: ${output} ${errors}`));
		}),
	);
	const timer = setTimeout(() => event.reject(new Error(`Worker readiness timeout: ${output} ${errors}`)), 15_000);
	return { child, closed, event: event.promise.finally(() => clearTimeout(timer)) };
}

it("recovers a safe tool after SIGKILL and reopens the result without a third execution", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-restart-success-"));
	try {
		for (const attempt of [0, 1, 2]) {
			const worker = start("resume", directory);
			try {
				const event = await worker.event;
				if (attempt === 0) {
					expect(event).toBe("READY");
					worker.child.kill("SIGKILL");
					expect((await worker.closed).signal).toBe("SIGKILL");
				} else {
					expect(event.startsWith("DONE:")).toBe(true);
					const result = JSON.parse(event.slice(5));
					expect(result.status).toBe("done");
					expect(result.diagnostics).toHaveLength(1);
					expect(result.answer.content[0].text).toBe("FINISHED AFTER BOUNDED RESTARTS");
					expect((await worker.closed).code).toBe(0);
				}
			} finally {
				if (worker.child.exitCode === null && worker.child.signalCode === null) {
					worker.child.kill("SIGKILL");
					await worker.closed;
				}
			}
		}
		expect(readFileSync(join(directory, "effects.log"), "utf8")).toBe("executed\nrecovered\n");
		expect(readFileSync(join(directory, "hooks.log"), "utf8")).toBe("hook\n");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

for (const [mode, interruptions, expectedCode, limit] of [
	["safe", 2, "restart_limit", 2],
	["unsafe", 1, "interrupted", 2],
	["workflow", 3, "RESTART_LIMIT", 2],
	["safe", 1, "RESTART_LIMIT", 0],
] as const) {
	it(`bounds ${mode} SIGKILL recovery at limit ${limit} without changing the other replay contracts`, async () => {
		const directory = mkdtempSync(join(tmpdir(), `tome-restart-${mode}-`));
		try {
			for (let attempt = 0; attempt <= interruptions; attempt++) {
				const process = start(mode, directory, limit);
				try {
					const event = await process.event;
					if (attempt < interruptions) {
						expect(event).toBe("READY");
						process.child.kill("SIGKILL");
						expect((await process.closed).signal).toBe("SIGKILL");
					} else {
						expect(event.startsWith("DONE:")).toBe(true);
						const result = JSON.parse(event.slice("DONE:".length));
						if (mode === "workflow" || limit === 0)
							expect(result.outcome).toMatchObject({ status: "failed", error: { code: expectedCode } });
						else {
							expect(result.status).toBe("done");
							expect(result.diagnostics).toEqual([[expect.objectContaining({ code: expectedCode })]]);
							expect(result.answer).toMatchObject({
								role: "assistant",
								content: [{ type: "text", text: "FINISHED AFTER BOUNDED RESTARTS" }],
							});
							if (mode === "safe") expect(existsSync(join(directory, "hooks.log"))).toBe(false);
						}
						expect((await process.closed).code).toBe(0);
					}
				} finally {
					if (process.child.exitCode === null && process.child.signalCode === null) {
						process.child.kill("SIGKILL");
						await process.closed;
					}
				}
			}
			expect(readFileSync(join(directory, "effects.log"), "utf8").trim().split("\n")).toHaveLength(interruptions);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
}

it("keeps activity recovery metadata unchanged across orderly engine close and reopen", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-orderly-recovery-")),
		database = join(directory, "engine.sqlite");
	const seen: ActivityContext["recovery"][] = [];
	let engine = await openNodeSqliteEngine(database, { maxReclaims: 2, pollIntervalMs: 10 });
	const entered = Promise.withResolvers<void>();
	const register = (block: boolean) =>
		engine.register({
			workflows: [
				{
					name: "orderly",
					async run(context) {
						await context.step("work", "work", null);
						return "done";
					},
				},
			],
			activities: {
				async work(_input, context) {
					seen.push(context.recovery);
					entered.resolve();
					if (block)
						await new Promise<void>((_resolve, reject) =>
							context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true }),
						);
					return null;
				},
			},
		});
	try {
		register(true);
		await engine.startRun({ runId: "orderly", workflow: "orderly", input: {} });
		await entered.promise;
		await engine.close();
		engine = await openNodeSqliteEngine(database, { maxReclaims: 2, pollIntervalMs: 10 });
		register(false);
		expect(await engine.waitForRun("orderly")).toEqual({ status: "completed", value: "done" });
		expect(seen).toEqual([
			{ reclaims: 0, maxReclaims: 2 },
			{ reclaims: 0, maxReclaims: 2 },
		]);
		expect((await engine.getRunRecord("orderly"))?.reclaimCount).toBe(0);
	} finally {
		await engine.close();
		rmSync(directory, { recursive: true, force: true });
	}
});
