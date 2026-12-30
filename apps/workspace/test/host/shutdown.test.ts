import { createDocuments, defineDocument, openDeferredDocument } from "@tome/agent/documents";
import { Type } from "typebox";
import { TomeDb } from "../../src/storage/database.js";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink } from "node:fs/promises";
import { request } from "node:http";
import { Readable } from "node:stream";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { setImmediate as nextTurn } from "node:timers/promises";
import { runCli } from "../../cli.js";
import * as tunnel from "../../plugins/devices/server/phone-tunnel.js";
import { acquireServerLock } from "../../src/host-lock.js";
import { createTomeServer } from "../../src/http/http-server.js";

it("starts the host with the service unit's home and data directories", async () => {
	const unit = await readFile(new URL("../../deploy/tome.service", import.meta.url), "utf8");
	const dirs = unit.match(/^StateDirectory=(.+)$/m)?.[1]?.split(/\s+/);
	const home = unit.match(/^Environment=HOME=\/var\/lib\/([\w-]+)$/m)?.[1];
	const data = unit.match(/^ExecStart=.* --data-dir \/var\/lib\/([\w-]+)(?=\s|$)/m)?.[1];
	if (!dirs || !home || !data) throw new Error("Missing host service paths");
	expect(dirs).toContain(home);
	expect(dirs).toContain(data);
	const root = await mkdtemp(join(tmpdir(), "tome-service-"));
	try {
		for (const dir of new Set([home, data])) await mkdir(join(root, dir), { mode: 0o700 });
		vi.stubEnv(process.platform === "win32" ? "USERPROFILE" : "HOME", join(root, home));
		const server = await createTomeServer({ dataDir: join(root, data), port: 0, webDistDir: null });
		try {
			expect(await (await fetch(`${server.url}/api/health`)).json()).toMatchObject({ ok: true, service: "tome" });
		} finally {
			await server.close();
		}
	} finally {
		vi.unstubAllEnvs();
		await rm(root, { recursive: true, force: true });
	}
});

it("refuses the home folder before opening the host, including through a directory link", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-data-dir-"));
	const home = await mkdtemp(join(dir, "home-"));
	const alias = join(dir, "alias");
	try {
		await chmod(home, 0o755);
		const before = (await stat(home)).mode;
		await symlink(home, alias, "junction");
		vi.stubEnv(process.platform === "win32" ? "USERPROFILE" : "HOME", home);
		expect(homedir()).toBe(home);
		for (const [dataDir, useLock] of [
			[home, true],
			[alias, false],
		] as const) {
			const start = createTomeServer({ dataDir, useLock, port: 0, webDistDir: null });
			await expect(start.then((host) => host.close())).rejects.toThrow(/dedicated data directory/);
		}
		await expect(TomeDb.open(alias).then((db) => db.close())).rejects.toThrow(/dedicated data directory/);
		expect((await stat(home)).mode).toBe(before);
		expect(await readdir(home)).toEqual([]);
	} finally {
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	}
});

it("finishes shutdown when a client stops sending a request body", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-drain-"));
	const reading = Promise.withResolvers<void>();
	const server = await createTomeServer({
		dataDir,
		port: 0,
		webDistDir: null,
		appExtensions: [
			{
				name: "upload",
				start: () => ({
					async handle({ req, res, url }) {
						if (url.pathname !== "/api/upload") return false;
						for await (const chunk of req) if (chunk.length) reading.resolve();
						res.end();
						return true;
					},
				}),
			},
		],
	});
	const upload = request(`${server.url}/api/upload`, { method: "POST", headers: { "x-tome-token": server.token } });
	upload.on("error", () => {});
	try {
		upload.write("part one");
		await reading.promise;
		const timeout = AbortSignal.timeout(5000);
		await Promise.race([server.close(), new Promise((done) => timeout.addEventListener("abort", done))]);
		expect(timeout.aborted).toBe(false);
		acquireServerLock(dataDir, 0).release();
	} finally {
		upload.destroy();
		await server.close();
		await rm(dataDir, { recursive: true, force: true });
	}
}, 10000);

it("saves pending conversation documents before releasing the workspace database", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-documents-"));
	const open = () => createTomeServer({ dataDir, port: 0, webDistDir: null });
	let server = await open();
	try {
		const { store } = server.runtime;
		const conversation = await store.createConversation();
		const draft = defineDocument({
			name: "draft",
			scope: "conversation",
			history: "latest",
			forkPolicy: "initial",
			schema: Type.Object({ text: Type.String() }),
			initial: () => ({ text: "" }),
		});
		const handle = await createDocuments(store).create(draft, { conversationId: conversation.id });
		const editor = await openDeferredDocument(store, handle, { withinMs: Infinity });
		editor.write({ text: "Ready for review" });
		await server.close();
		server = await open();
		expect(await createDocuments(server.runtime.store).read(handle)).toEqual({ text: "Ready for review" });
		expect(() => editor.write({ text: "Too late" })).toThrow(/closing/);
	} finally {
		await server.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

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

it.each(["end", "error", "disconnected"])(
	"stops once and releases the host when the desktop pipe reports %s",
	async (event) => {
		const dataDir = await mkdtemp(join(tmpdir(), "tome-pipe-"));
		const pipe = new Readable({ read() {} });
		if (event === "disconnected") pipe.destroy();
		const input = vi.spyOn(process, "stdin", "get").mockReturnValue(pipe as typeof process.stdin);
		const exit = vi.spyOn(process, "exit").mockImplementation(vi.fn<typeof process.exit>());
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		vi.stubEnv("TOME_HOST_LAUNCH", "desktop");
		vi.stubEnv("TOME_DESKTOP_PIPE", "1");
		try {
			await runCli(["--data-dir", dataDir, "--port", "0"]);
			if (event !== "disconnected") {
				expect(exit).not.toHaveBeenCalled();
				if (event === "error") pipe.destroy(new Error("Window closed"));
				else pipe.push(null);
			}
			await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
			expect(exit).toHaveBeenCalledOnce();
			expect(pipe.listenerCount("end")).toBe(0);
			expect(pipe.listenerCount("error")).toBe(0);
			acquireServerLock(dataDir, 0).release();
		} finally {
			pipe.destroy();
			input.mockRestore();
			log.mockRestore();
			exit.mockRestore();
			vi.unstubAllEnvs();
			await rm(dataDir, { recursive: true, force: true });
		}
	},
);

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

it("responds with 503 while a temporary listener starts and preserves a cleanup error alongside a startup failure", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-phone-start-"));
	const failure = new Error("Link setup failed");
	const cleanup = new Error("Cannot finish shutdown");
	const close = TomeDb.prototype.close;
	const closeMock = vi.spyOn(TomeDb.prototype, "close").mockImplementationOnce(async function (this: TomeDb) {
		await close.call(this);
		throw cleanup;
	});
	let status: number | undefined;
	const start = vi.spyOn(tunnel, "temporaryPhoneTunnel").mockImplementationOnce(async (port) => {
		const request = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(4000) });
		status = request.status;
		await request.text();
		throw failure;
	});
	try {
		await expect(
			createTomeServer({ dataDir: dir, port: 0, webDistDir: null, temporaryPhoneEmail: "owner@example.org" }),
		).rejects.toMatchObject({ name: "AggregateError", errors: [failure, cleanup] });
		expect(status).toBe(503);
		acquireServerLock(dir, 0).release();
	} finally {
		start.mockRestore();
		closeMock.mockRestore();
		await rm(dir, { recursive: true, force: true });
	}
});
