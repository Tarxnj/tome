import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { setImmediate as nextTurn } from "node:timers/promises";
import { runCli } from "../../cli.js";
import * as tunnel from "../../plugins/devices/server/phone-tunnel.js";
import { acquireServerLock } from "../../src/host-lock.js";
import { createTomeServer } from "../../src/http/http-server.js";

it("reports shutdown failures, releases ownership and drains once for concurrent callers", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-close-"));
	try {
		const server = await createTomeServer({ dataDir, port: 0, webDistDir: null });
		const closed = server.runtime.close.bind(server.runtime);
		const failure = new Error("checkpoint failed");
		const runtime = vi.spyOn(server.runtime, "close").mockImplementation(async () => {
			await closed();
			throw failure;
		});
		const db = vi.spyOn(server.db, "close");
		const results = await Promise.allSettled([server.close(), server.close()]);
		expect(runtime).toHaveBeenCalledTimes(1);
		expect(db).toHaveBeenCalledTimes(1);
		acquireServerLock(dataDir, 0).release();
		expect(results).toEqual(Array(2).fill({ status: "rejected", reason: failure }));
	} finally {
		await rm(dataDir, { recursive: true, force: true });
	}
});

it.each([false, true])(
	"handles stop signals from the ready message through tunnel cleanup (failure=%s)",
	async (fail) => {
		const dataDir = await mkdtemp(join(tmpdir(), "tome-signals-"));
		const release = Promise.withResolvers<void>();
		const stop = vi.fn(async () => {
			await release.promise;
			if (fail) throw new Error("Tunnel shutdown failed");
		});
		const start = vi.spyOn(tunnel, "startPhoneTunnel").mockResolvedValue(stop);
		const exit = vi.spyOn(process, "exit").mockImplementation(vi.fn<typeof process.exit>());
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const signals = ["SIGINT", "SIGTERM"] as const;
		const original = new Set(signals.flatMap((signal) => process.listeners(signal)));
		const handlers = (signal: NodeJS.Signals) => process.listeners(signal).filter((fn) => !original.has(fn));
		let armed = false;
		const log = vi.spyOn(console, "log").mockImplementation((text) => {
			if (String(text).startsWith("tome ready at ")) armed = signals.every((sig) => handlers(sig).length === 1);
		});
		vi.stubEnv("TOME_TUNNEL_TOKEN_FILE", join(dataDir, "test-token"));
		vi.stubEnv("TOME_PHONE_ORIGIN", "https://phone.example.org");
		vi.stubEnv("TOME_PHONE_PORT", "0");
		try {
			await runCli(["--data-dir", dataDir, "--port", "0"]);
			expect(start).toHaveBeenCalledOnce();
			for (const signal of signals) for (const handler of handlers(signal)) handler(signal);
			await nextTurn();
			const early = exit.mock.calls.length;
			release.resolve();
			await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(fail ? 1 : 0));
			expect(armed).toBe(true);
			expect(early).toBe(0);
			expect(exit).toHaveBeenCalledOnce();
			expect(stop).toHaveBeenCalledOnce();
			for (const signal of signals) expect(handlers(signal)).toHaveLength(0);
			expect(error).toHaveBeenCalledTimes(fail ? 1 : 0);
			acquireServerLock(dataDir, 0).release();
		} finally {
			release.resolve();
			for (const signal of signals) for (const handler of handlers(signal)) process.off(signal, handler);
			vi.unstubAllEnvs();
			log.mockRestore();
			error.mockRestore();
			exit.mockRestore();
			start.mockRestore();
			await rm(dataDir, { recursive: true, force: true });
		}
	},
);
