import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { createTomeServer } from "../../src/http/http-server.js";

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
