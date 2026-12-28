import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

function nextReport(child: ChildProcess) {
	return Promise.race([
		once(child, "message"),
		once(child, "exit").then(([code, signal]) => {
			throw new Error(`Recovery host exited before reporting (${signal ?? code})`);
		}),
	]);
}

const interruptions = [
	{ replay: "safe", point: "inside", runs: 2, status: "done" },
	{ replay: "unsafe", point: "inside", runs: 1, status: "error" },
	{ replay: "safe", point: "committed", runs: 1, status: "done" },
	{ replay: "unsafe", point: "approval", runs: 1, status: "done" },
	{ replay: "unsafe", point: "nested-approval", runs: 1, status: "done" },
	{ replay: "unsafe", point: "nested-handoff", runs: 1, status: "done" },
];

it.each(["NORMAL", "FULL"].flatMap((sync) => interruptions.map((test) => ({ ...test, sync }))))(
	"restores the $replay tool when the host is killed at $point ($sync)",
	async ({ replay, point, runs, status, sync }) => {
		const dir = await mkdtemp(join(tmpdir(), "tome-power-"));
		let rebooted = false;
		const nested = point.startsWith("nested-");
		const probe = nested
			? { name: "codemode", arguments: JSON.stringify({ code: "return await tools.recovery_probe({})" }) }
			: { name: "recovery_probe", arguments: "{}" };
		const provider = createServer(async (req, res) => {
			let input = "";
			for await (const part of req) input += part;
			const replying = JSON.parse(input).messages.some((m: { role: string }) => m.role === "tool");
			if (point === "committed" && replying && !rebooted) return;
			const delta = replying
				? { role: "assistant", content: "Recovered." }
				: {
						role: "assistant",
						tool_calls: [{ index: 0, id: "probe", type: "function", function: probe }],
					};
			const chunk = (delta: object, finish: string | null) =>
				"data: " +
				JSON.stringify({
					id: "test",
					model: "model",
					object: "chat.completion.chunk",
					choices: [{ index: 0, delta, finish_reason: finish }],
				}) +
				"\n\n";
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end(`${chunk(delta, null) + chunk({}, replying ? "stop" : "tool_calls")}data: [DONE]\n\n`);
		});
		await new Promise<void>((ok) => provider.listen(0, "127.0.0.1", ok));
		const address = provider.address();
		if (!address || typeof address === "string") throw new Error("Missing local provider");
		const start = (phase: string) =>
			fork(
				new URL("./fixtures/recovery-host.mjs", import.meta.url),
				[dir, phase, replay, `http://127.0.0.1:${address.port}/v1`, point],
				{
					execArgv: ["--import", "tsx"],
					stdio: ["ignore", "ignore", "inherit", "ipc"],
					env: { ...process.env, TOME_SQLITE_SYNCHRONOUS: sync },
				},
			);
		const first = start("start");
		let second: ReturnType<typeof start> | undefined;
		try {
			const [before] = await nextReport(first);
			expect(before.point).toBe(point);
			const killed = once(first, "exit");
			first.kill("SIGKILL");
			expect((await killed)[1]).toBe("SIGKILL");
			rebooted = true;
			second = start("recover");
			const recoveredExit = once(second, "exit");
			if (point === "approval" || nested) {
				const [pending] = await nextReport(second);
				expect(pending.approvalId).toBe(before.approvalId);
				await expect(readFile(join(dir, "executions"))).rejects.toHaveProperty("code", "ENOENT");
				second.send("approve");
			}
			const [result] = await nextReport(second);
			expect(await recoveredExit).toEqual([0, null]);
			expect(result.sync.synchronous).toBe(sync === "NORMAL" ? 1 : 2);
			expect(result.pendingApprovals).toEqual([]);
			expect(result.messages).toEqual(expect.arrayContaining([expect.objectContaining({ content: "Recovered." })]));
			const calls = result.messages.flatMap(
				(m: { calls?: { name: string; status: string; result: string }[] }) => m.calls ?? [],
			);
			if (nested) {
				expect(calls).toMatchObject([
					{ id: "probe", name: "codemode", status: "done" },
					{ id: "probe/c1", parentCallId: "probe", name: "recovery_probe", status: "done" },
				]);
			} else expect(calls).toHaveLength(1);
			if (status === "error") {
				expect(calls[0].result).toContain("Working before interruption");
				expect(calls[0].result).toContain("may have partially");
			}
			expect(calls[0].status).toBe(status);
			if (nested) expect(calls[0].result).toContain("Probe completed.");
			expect((await readFile(join(dir, "executions"), "utf8")).trim().split("\n")).toHaveLength(runs);
		} finally {
			for (const child of [first, second])
				if (child && child.exitCode === null && child.signalCode === null) {
					const stopped = once(child, "exit");
					child.kill("SIGKILL");
					await stopped;
				}
			await rm(dir, { recursive: true, force: true });
			provider.closeAllConnections();
			await new Promise<void>((ok) => provider.close(() => ok()));
		}
	},
	// Includes two cold host launches and the separate waits for a crash point and for recovery.
	60_000,
);
