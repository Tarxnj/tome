import { objectInbox } from "@tome/kit/objects";
import { connectProcessSamples } from "@tome/kit/workers";
import { fork } from "node:child_process";
import { on, once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import type { SessionCommand, SessionEvent } from "../../src/workers/session-workers.js";
import { createTomeServer } from "../../src/http/http-server.js";

it("does not admit an early module change or a bad depth, and ignores unknown commands", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-bad-worker-"));
	const child = fork(new URL("../../src/workers/session-worker.ts", import.meta.url), {
		execArgv: ["--import", "tsx"],
		serialization: "advanced",
		stdio: ["ignore", "ignore", "pipe", "ipc"],
	});
	const closed = once(child, "close");
	let errors = "";
	child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
		errors += chunk;
	});
	try {
		const acknowledgement = Promise.race([
			once(child, "message", { signal: AbortSignal.timeout(15000) }),
			closed.then(() => {
				throw new Error("Worker exited before acknowledging the change");
			}),
		]);
		child.send({ kind: "unknown" });
		child.send({ kind: "modules", seq: 1, change: { phase: "activate" } } satisfies SessionCommand);
		expect((await acknowledgement)[0]).toEqual({ kind: "modules", seq: 1, error: "Chat worker is not ready." });
		child.send({
			kind: "start",
			sessionKey: Buffer.alloc(32, 47),
			id: 1,
			sources: [],
			epoch: 0,
			settings: {
				files: [],
				dataDir: dir,
				disabledExtensions: [],
				maxSubagentDepth: 0,
				preview: false,
				isolate: false,
			},
		} satisfies SessionCommand);
		expect((await closed)[0]).toBe(1);
		expect(errors).toContain("maxSubagentDepth must be a positive integer");
		await expect(
			createTomeServer({ dataDir: dir, webDistDir: null, port: 0, maxSubagentDepth: 1.5 }),
		).rejects.toThrow(/maxSubagentDepth/);
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill();
		await closed;
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps the last valid connections after a rejected source reload", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-reload-"));
	const child = fork(new URL("../../src/workers/session-worker.ts", import.meta.url), {
		execArgv: ["--import", "tsx"],
		serialization: "advanced",
		stdio: ["ignore", "ignore", "pipe", "ipc"],
	});
	const closed = once(child, "close");
	let errors = "";
	child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
		errors += chunk;
	});
	try {
		const source = {
			connectionId: "current",
			id: "studio",
			name: "Studio",
			slug: "studio",
			bindings: [],
			googleWorkspace: false,
		};
		const command = (message: SessionCommand) => child.send(message);
		command({
			kind: "start",
			sessionKey: Buffer.alloc(32, 47),
			id: 1,
			epoch: 0,
			settings: { files: [], dataDir, disabledExtensions: [], maxSubagentDepth: 3, preview: false, isolate: false },
			sources: [source],
		});
		const replies = on(child, "message", { signal: AbortSignal.timeout(15000), close: ["close"] });
		command({ kind: "reload", sources: [source, source] });
		command({ kind: "modules", seq: 1, change: { phase: "stage", files: [] } });
		expect((await replies.next()).value?.[0], errors).toEqual({ kind: "ready", revisions: [] });
		expect((await replies.next()).value?.[0], errors).toEqual({ kind: "modules", seq: 1 });
		command({ kind: "modules", seq: 2, change: { phase: "activate" } });
		expect((await replies.next()).value?.[0], errors).toEqual({ kind: "modules", seq: 2, revisions: [] });
		command({ kind: "heartbeat" });
		expect((await replies.next()).value?.[0], errors).toEqual({ kind: "heartbeat" });
		const input = objectInbox((frame) => command({ kind: "inspection", frame }));
		const samples = connectProcessSamples(input);
		child.on("message", (message: SessionEvent) => {
			if (message.kind === "inspection") input.receive(message.frame);
		});
		const reading = await samples.inspect(AbortSignal.timeout(5000));
		expect(reading.pid).toBe(child.pid);
		expect(reading.heap).toBeGreaterThan(0);
		expect(reading.rss).toBeGreaterThan(0);
		samples.close();
		command({ kind: "close" });
		expect((await closed)[0]).toBe(0);
		expect(errors).toMatch(/duplicate|already|conflict/i);
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill();
		await closed;
		await rm(dataDir, { recursive: true, force: true });
	}
});
