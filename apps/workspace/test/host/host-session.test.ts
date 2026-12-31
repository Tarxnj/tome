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

it("negotiates a fresh compressed workspace without changing chat summaries", async () => {
	const app = await createTestHost();
	onTestFinished(app.dispose);
	const get = (accept: string) => app.request("/api/bootstrap", { headers: { "accept-encoding": accept } });
	const { id } = await app.host.runtime.createChannel({ agentId: "agent-tome", opening: "Review Montréal ☀" });
	const plain = await get("gzip;q=0, identity");
	expect(plain.headers.get("content-encoding")).toBeNull();
	expect(plain.headers.get("vary")).toBe("Accept-Encoding");
	const original = await plain.text();
	expect(original).toContain(id);
	expect(original).toContain("Review Montréal ☀");

	const zipped = await get("br, gzip, deflate");
	expect(zipped.status).toBe(200);
	expect(zipped.headers.get("content-encoding")).toBe("gzip");
	expect(zipped.headers.get("vary")).toBe("Accept-Encoding");
	expect(zipped.headers.get("cache-control")).toBe("no-store");
	expect(zipped.headers.get("content-type")).toContain("application/json");
	const size = Number(zipped.headers.get("content-length"));
	expect(size).toBeGreaterThan(0);
	expect(size).toBeLessThan(Buffer.byteLength(original));
	expect(await zipped.text()).toBe(original);

	const next = await app.host.runtime.createChannel({ agentId: "agent-tome", opening: "Updated" });
	const refreshed = await get("gzip, identity;q=0");
	expect(await refreshed.text()).toContain(next.id);
	const unavailable = await get("br, *;q=0");
	expect(unavailable.status).toBe(406);
	expect(await unavailable.text()).toBe("");
});

it("serves a new workspace snapshot after a client disconnects during startup", async () => {
	const app = await createTestHost();
	onTestFinished(app.dispose);
	const ready = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const { runtime } = app.host;
	const list = runtime.listChannels.bind(runtime);
	vi.spyOn(runtime, "listChannels").mockImplementationOnce(async (...args) => {
		const channels = await list(...args);
		ready.resolve();
		await resume.promise;
		return channels;
	});
	const controller = new AbortController();
	const request = app.request("/api/bootstrap", {
		signal: controller.signal,
		headers: { "accept-encoding": "gzip" },
	});
	try {
		await ready.promise;
		controller.abort();
		await expect(request).rejects.toMatchObject({ name: "AbortError" });
	} finally {
		resume.resolve();
	}
	const chat = await runtime.createChannel({ agentId: "agent-tome" });
	expect(await (await app.request("/api/bootstrap")).text()).toContain(chat.id);
});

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

async function openingStatus(socket: WebSocket) {
	try {
		return await new Promise<number>((resolve, reject) => {
			socket.once("error", reject);
			socket.once("open", () => resolve(101));
			socket.once("unexpected-response", (_request, response) => {
				response.resume();
				resolve(response.statusCode ?? 0);
			});
		});
	} finally {
		socket.terminate();
	}
}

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
			expect(await openingStatus(socket)).toBe(status);
		}
	} finally {
		await server.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it.each(["terminal", "screen"])("refuses a %s upgrade if the phone signs out during setup", async (path) => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-upgrade-"));
	const origin = "https://phone.example";
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null, phone: { origin, port: 0 } });
	const remote = `http://127.0.0.1:${host.phonePort}`;
	try {
		const issue = await fetch(`${host.url}/api/devices/pair`, {
			method: "POST",
			headers: { "x-tome-token": host.token },
		});
		const pair = await fetch(`${remote}/pair`, {
			method: "POST",
			redirect: "manual",
			headers: { origin },
			body: new URLSearchParams({ name: "Phone", code: (await issue.json()).code }),
		});
		const headers = { cookie: pair.headers.get("set-cookie")?.split(";")[0] ?? "", origin };
		const session = `${remote}/api/device-session`;
		expect((await fetch(session, { headers })).status).toBe(200);
		const load = host.db.getAgent.bind(host.db);
		let signedOut = false;
		vi.spyOn(host.db, "getAgent").mockImplementationOnce(async (...args) => {
			const agent = await load(...args);
			signedOut = (await fetch(session, { method: "DELETE", headers })).ok;
			return agent;
		});
		vi.spyOn(host.computer, "attachTerminalSocket").mockImplementation(() => {});
		vi.spyOn(host.computer, "attachScreenSocket").mockResolvedValue();
		const socket = new WebSocket(`${remote.replace("http:", "ws:")}/ws/computers/agent-tome/${path}`, {
			headers,
			handshakeTimeout: 3000,
		});
		const status = await openingStatus(socket);
		expect(signedOut).toBe(true);
		expect(status).toBe(401);
	} finally {
		vi.restoreAllMocks();
		await host.close();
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

it.each([true, false])(
	"refuses an unavailable named terminal with a local terminal backend = %s",
	async (available) => {
		const availability = vi.spyOn(terminals, "hasNamedTerminals").mockReturnValue(available);
		onTestFinished(() => availability.mockRestore());
		const app = await createTestHost();
		const { host } = app;
		const list = vi.spyOn(TerminalSessions.prototype, "list").mockResolvedValue([]);
		try {
			const { id } = await host.runtime.createChannel({ agentId: "agent-tome" });
			const path = `computers/agent-tome/terminal?channelId=${id}&session=gone`;
			await host.db.updateAgent("agent-tome", { enabledTools: [] });
			await refused(host, path);
			await refused(host, `${path}&stream=bytes`);
			expect(list).not.toHaveBeenCalled();
			await host.db.updateAgent("agent-tome", { enabledTools: ["terminal"] });
			await refused(host, path);
			expect(list).toHaveBeenCalledTimes(available ? 1 : 0);
			if (available) {
				list.mockRejectedValueOnce(new Error("Session list unavailable"));
				await refused(host, path);
				expect(list).toHaveBeenCalledTimes(2);
				const socket = new WebSocket(`${host.url.replace("http:", "ws:")}/ws/${path}&stream=bytes`, [
					`tome-token.${host.token}`,
				]);
				const [[body], [code]] = await Promise.all([once(socket, "message"), once(socket, "close")]);
				expect(JSON.parse(String(body))).toEqual({ type: "ended" });
				expect(code).toBe(1000);
			} else {
				await refused(host, `${path}&stream=bytes`);
			}
			await refused(host, "events", "unknown");
		} finally {
			list.mockRestore();
			await app.dispose();
		}
	},
);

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
