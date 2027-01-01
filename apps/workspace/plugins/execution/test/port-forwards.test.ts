import { SshMachine } from "@tome/environments/node";
import { portForwards } from "../server/port-forwards.js";
import { createServer } from "node:net";
import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";

afterEach(() => {
	vi.unstubAllEnvs();
});

it("reuses a local listener on concurrent opens and can rename, list and release it", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	const { api } = await startServer();
	const open = (port = 3000, machine = "studio", name = "Preview") =>
		api<{ port: number }>("/api/machines", {
			method: "POST",
			body: JSON.stringify({ machine, port, name }),
		});
	expect((await open(0)).status).toBe(400);
	expect((await open(80, "missing")).status).toBe(404);
	const [a, b] = await Promise.all([open(), open()]);
	expect([a.status, b.status].sort()).toEqual([200, 201]);
	const { port } = a.data;
	expect(b.data.port).toBe(port);
	const path = `/api/machines?port=${port}`;
	const rename = (name: string) => api(path, { method: "PATCH", body: JSON.stringify({ name }) });
	expect((await rename("Demo\npreview")).status).toBe(400);
	expect((await rename("Demo")).status).toBe(200);
	expect((await open()).data).toEqual({ port, reused: true });
	expect((await api("/api/machines")).data).toMatchObject({
		forwards: [{ machine: "studio", remote: 3000, port, name: "Demo" }],
	});
	expect((await api(path, { method: "DELETE" })).status).toBe(200);
	expect((await rename("Gone")).status).toBe(404);
	expect((await api(path, { method: "DELETE" })).status).toBe(404);
	const listener = createServer().listen(port, "127.0.0.1");
	try {
		await once(listener, "listening");
	} finally {
		listener.close();
	}
});

it("allows a failed forward to be retried and releases the preview mapping on close", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	const { api, server } = await startServer();
	const listen = vi.spyOn(SshMachine.prototype, "forward").mockRejectedValueOnce(new Error("Port unavailable"));
	try {
		const open = () =>
			api<{ port: number }>("/api/machines", {
				method: "POST",
				body: JSON.stringify({ machine: "studio", port: 5173, name: "Web" }),
			});
		expect((await open()).status).toBe(500);
		expect((await api("/api/machines")).data).toMatchObject({ forwards: [] });
		const {
			status,
			data: { port },
		} = await open();
		expect(status).toBe(201);
		expect(listen).toHaveBeenCalledTimes(2);
		expect(portForwards(server.db)?.get(port)).toMatchObject({ machine: "studio", remote: 5173, name: "Web" });
		expect((await api("/api/machines", { method: "PUT" })).status).toBe(404);
		expect((await api(`/api/machines?port=${port}`, { method: "DELETE" })).status).toBe(200);
		expect(portForwards(server.db)?.get(port)).toBeUndefined();
	} finally {
		listen.mockRestore();
	}
});
