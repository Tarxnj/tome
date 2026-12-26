import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("serves registered UI extensions only to signed-in clients and replaces the list atomically", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-ui-"));
	const panel = { id: "agenda", name: "Agenda", views: ["panel" as const], html: "<p>Agenda</p>" };
	const server = await createTomeServer({ port: 0, dataDir: dir, webDistDir: null, uiExtensions: [panel] });
	const url = `${server.url}/api/ui-extensions`;
	const read = async () => {
		const res = await fetch(url, { headers: { "x-tome-token": server.token } });
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("application/json");
		return res.json();
	};
	try {
		expect((await fetch(url)).status).toBe(401);
		expect(await read()).toEqual([panel]);
		expect(() => server.reloadUiExtensions([panel, panel])).toThrow(/duplicate/i);
		expect(() => server.reloadUiExtensions([{ ...panel, id: "../agenda" }])).toThrow();
		expect(() => server.reloadUiExtensions([{ ...panel, views: [] }])).toThrow();
		expect(() => server.reloadUiExtensions([{ ...panel, views: ["panel", "panel"] }])).toThrow();
		expect(() => server.reloadUiExtensions([{ ...panel, name: "  " }])).toThrow();
		expect(() => server.reloadUiExtensions([{ ...panel, html: "x".repeat(262145) }])).toThrow();
		expect(await read()).toEqual([panel]);
		server.reloadUiExtensions([]);
		expect(await read()).toEqual([]);
	} finally {
		await server.close();
		await rm(dir, { recursive: true, force: true });
	}
});
