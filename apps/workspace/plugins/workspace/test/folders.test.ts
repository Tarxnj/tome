import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("lists visible host folders one level at a time without following links or exposing files", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-folders-"));
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	const url = `${host.url}/api/workspace-folders?root=workspaces`;
	const list = (path: string) =>
		fetch(`${url}&path=${encodeURIComponent(path)}`, { headers: { "x-tome-token": host.token } });
	try {
		const folder = "Weekly & Monthly";
		const root = join(host.db.workspacesDir, folder);
		await mkdir(join(root, "Invoices"), { recursive: true });
		await mkdir(join(root, ".private"));
		await writeFile(join(root, "report.txt"), "example");
		await symlink(dataDir, join(root, "redirect"), "junction");
		expect((await fetch(url)).status).toBe(401);
		const response = await list(folder);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ directory: await realpath(root), folders: ["Invoices"] });
		expect((await list(`${folder}/Invoices`)).status).toBe(200);
		for (const path of [
			"..",
			"/root",
			"../data",
			`${folder}/.private`,
			`${folder}/redirect`,
			"gone",
			`${folder}/report.txt`,
		])
			expect((await list(path)).ok).toBe(false);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
