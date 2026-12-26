import { writeFile, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";

async function projectHost() {
	const { request, host, dispose } = await createTestHost();
	onTestFinished(dispose);
	const create = (directory: string) =>
		request("/api/projects", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ base: "agent-tome", name: "Manual", directory }),
		});
	return { host, create };
}

it("rejects files in place of folders and still creates missing project folders", async () => {
	const { host, create } = await projectHost();
	const file = join(host.db.workspacesDir, "notes.txt");
	await writeFile(file, "private");
	for (const path of [file, join(file, "draft")]) {
		const response = await create(path);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: expect.stringMatching(/folder/i) });
	}
	expect(await readFile(file, "utf8")).toBe("private");
	expect((await host.db.listAgents()).some((agent) => agent.name === "Manual")).toBe(false);
	const directory = join(host.db.workspacesDir, "manual", "draft");
	expect((await create(directory)).status).toBe(201);
	expect((await stat(directory)).isDirectory()).toBe(true);
});

it("reports a storage failure for a valid folder and saves one project on retry", async () => {
	const { host, create } = await projectHost();
	const directory = join(host.db.workspacesDir, "manual");
	await host.db.sqlite.exec(`CREATE TEMP TRIGGER reject_project BEFORE INSERT ON tome_app_agents
		BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END;`);
	expect((await create(directory)).status).toBe(500);
	expect((await host.db.listAgents()).some((agent) => agent.name === "Manual")).toBe(false);
	await host.db.sqlite.exec("DROP TRIGGER reject_project");
	expect((await create(directory)).status).toBe(201);
	expect((await host.db.listAgents()).filter((agent) => agent.name === "Manual")).toHaveLength(1);
});
