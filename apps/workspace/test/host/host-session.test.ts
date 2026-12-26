import * as terminals from "../../plugins/execution/server/terminals.js";
import { createTestHost } from "../../src/extensions/testing.js";
import { TerminalSessions } from "@tome/environments/node";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { WebSocket } from "ws";
import { createTomeServer } from "../../src/http/http-server.js";

it.runIf(Object.values(networkInterfaces()).some((addresses) => addresses?.some((ip) => ip.address === "::1")))(
	"returns a usable IPv6 loopback origin",
	async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "tome-ipv6-"));
		const server = await createTomeServer({ host: "::1", dataDir, port: 0, devMode: true, webDistDir: null });
		try {
			const session = await fetch(`${server.url}/api/session`, { headers: { origin: server.url } });
			expect(await session.json()).toEqual({ token: server.token });
		} finally {
			await server.close();
			await rm(dataDir, { recursive: true, force: true });
		}
	},
);

it("interrupts a partial response when a streaming route fails", async () => {
	const fail = Promise.withResolvers<void>();
	const app = await createTestHost({
		appExtensions: [
			{
				name: "stream",
				start: () => ({
					async handle({ url, res }) {
						if (url.pathname !== "/api/stream") return false;
						res.write("partial");
						await fail.promise;
						throw new Error("Lost the upstream stream");
					},
				}),
			},
		],
	});
	const deadline = AbortSignal.timeout(2000);
	try {
		const response = await app.request("/api/stream", { signal: deadline });
		fail.resolve();
		await expect(response.text()).rejects.toThrow();
		expect(deadline.aborted).toBe(false);
		expect((await app.request("/api/health")).ok).toBe(true);
	} finally {
		fail.resolve();
		await app.dispose();
	}
});

it("validates the development session origin and rejects unauthorized or missing socket endpoints", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-session-"));
	const server = await createTomeServer({ dataDir, port: 0, devMode: true, webDistDir: null });
	try {
		const request = (path: string, origin: string) => fetch(server.url + path, { headers: { origin } });
		expect((await request("/api/session", "https://other.example")).status).toBe(403);
		expect((await request("/api/bootstrap", "https://other.example")).status).toBe(403);
		const session = await request("/api/session", server.url);
		expect(session.headers.get("set-cookie")).toContain("HttpOnly");
		expect(await session.json()).toEqual({ token: server.token });
		const root = `${server.url.replace("http:", "ws:")}/ws/`;
		for (const [path, status] of [
			["events", 401],
			["missing", 404],
			["computers/missing/terminal", 404],
			["computers/missing/screen", 404],
		] as const) {
			const socket = new WebSocket(root + path, status === 401 ? [] : [`tome-token.${server.token}`]);
			try {
				const code = await new Promise<number>((resolve, reject) => {
					socket.once("error", reject);
					socket.once("open", () => reject(new Error("Unexpected upgrade")));
					socket.once("unexpected-response", (_req, res) => {
						res.resume();
						resolve(res.statusCode ?? 0);
					});
				});
				expect(code).toBe(status);
			} finally {
				socket.terminate();
			}
		}
	} finally {
		await server.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("drops a silent event connection and keeps a responsive one", async () => {
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const app = await createTestHost();
	const url = `${app.host.url.replace("http:", "ws:")}/ws/events`;
	const connect = (autoPong: boolean) => new WebSocket(url, [`tome-token.${app.host.token}`], { autoPong });
	const silent = connect(false);
	const active = connect(true);
	try {
		await Promise.all([once(silent, "open"), once(active, "open")]);
		const pings = Promise.all([once(silent, "ping"), once(active, "ping")]);
		await vi.advanceTimersByTimeAsync(25_000);
		await pings;
		const roundTrip = once(active, "pong");
		active.ping();
		await roundTrip;
		const options = { signal: AbortSignal.timeout(2000) };
		const closed = once(silent, "close", options);
		const next = once(active, "ping", options);
		await vi.advanceTimersByTimeAsync(25_000);
		await Promise.all([closed, next]);
		expect(active.readyState).toBe(WebSocket.OPEN);
	} finally {
		silent.terminate();
		active.terminate();
		await app.dispose();
	}
});

it("requires a host token before enabling tasks from a remote device", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-remote-"));
	vi.stubEnv("TOME_A2A_TOKEN", undefined);
	try {
		await expect(
			createTomeServer({
				dataDir,
				port: 0,
				webDistDir: null,
				phone: { origin: "https://phone.example", port: 0, remoteTasks: true },
			}),
		).rejects.toThrow(/TOME_A2A_TOKEN/);
	} finally {
		vi.unstubAllEnvs();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it.each([true, false])("refuses an unavailable named terminal with tmux present = %s", async (available) => {
	const availability = vi.spyOn(terminals, "hasTmux").mockReturnValue(available);
	onTestFinished(() => availability.mockRestore());
	const app = await createTestHost();
	const { host } = app;
	const list = vi.spyOn(TerminalSessions.prototype, "list").mockResolvedValue([]);
	try {
		const { id } = await host.runtime.createChannel({ agentId: "agent-tome" });
		const path = `computers/agent-tome/terminal?channelId=${id}&session=gone`;
		await host.db.updateAgent("agent-tome", { enabledTools: [] });
		await refused(host, path);
		expect(list).not.toHaveBeenCalled();
		await host.db.updateAgent("agent-tome", { enabledTools: ["terminal"] });
		await refused(host, path);
		expect(list).toHaveBeenCalledTimes(available ? 1 : 0);
		if (available) {
			list.mockRejectedValueOnce(new Error("Session list unavailable"));
			await refused(host, path);
			expect(list).toHaveBeenCalledTimes(2);
		}
		await refused(host, "events", "unknown");
	} finally {
		list.mockRestore();
		await app.dispose();
	}
});

it("rejects a computer socket when the computer feature is disabled", async () => {
	const app = await createTestHost({ disabledApps: ["computer"] });
	try {
		await refused(app.host, "computers/agent-tome/screen");
	} finally {
		await app.dispose();
	}
});

async function refused(host: { url: string; token: string }, path: string, protocol?: string) {
	const socket = new WebSocket(
		`${host.url.replace("http:", "ws:")}/ws/${path}`,
		[protocol ?? `tome-token.${host.token}`],
		{ headers: { "x-tome-token": host.token }, handshakeTimeout: 3000 },
	);
	const opened = vi.fn();
	socket.on("open", () => {
		opened();
		socket.close();
	});
	const error = await new Promise<Error | undefined>((resolve) => {
		socket.once("error", resolve);
		socket.once("close", () => resolve(undefined));
	});
	expect(opened).not.toHaveBeenCalled();
	expect(error).toBeInstanceOf(Error);
}
