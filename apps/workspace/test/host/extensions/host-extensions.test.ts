import { readFile, readdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { defineTool, defineExtension } from "@tome/agent";
import { Type } from "@tome/ai";
import { it, expect, vi } from "vitest";
import { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import { createTomeServer } from "../../../src/http/http-server.js";

it("loads only configured host modules and keeps programmatic tools on reload", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-plugins-"));
	const path = join(dataDir, "demo.mjs");
	const moduleText = (name: string) =>
		`export default { name:"sample",ui:{id:"guide",name:"Guide",views:["panel"],html:"<p>${name}</p>"},toolView:{id:"demo",name:"Demo",tool:"${name}",card:"<p>Output</p>"},tools:[{name:"${name}",parameters:{type:"object",properties:{}},description:"Demo",execute:async()=>({output:[]})}]}`;
	await writeFile(path, moduleText("alpha"));
	await writeFile(join(dataDir, "untrusted.mjs"), 'throw new Error("Do not import unlisted files")');
	try {
		const server = await createTomeServer({
			dataDir,
			port: 0,
			webDistDir: null,
			extensionFiles: [path],
			watchExtensions: true,
			extensions: [
				defineExtension({
					name: "fixed",
					tools: [
						defineTool({
							name: "constant",
							description: "Always available",
							parameters: Type.Object({}),
							async execute() {
								return { output: [] };
							},
						}),
					],
				}),
			],
		});
		try {
			const url = `${server.url}/api/tool-views`;
			const read = async (route = url) => (await fetch(route, { headers: { "x-tome-token": server.token } })).json();
			expect((await fetch(url)).status).toBe(401);
			expect(server.runtime.extensionTools).toEqual(["constant", "alpha"]);
			expect(await read()).toMatchObject([{ id: "demo", tool: "alpha" }]);
			const panels = `${server.url}/api/ui-extensions`;
			expect(await read(panels)).toMatchObject([{ html: "<p>alpha</p>" }]);
			const panel = { id: "guide", name: "Guide", views: ["panel"] as const, html: "<b>FAQ</b>" };
			expect(() => server.reloadUiExtensions([panel])).toThrow(/duplicate/i);
			server.reloadUiExtensions([{ ...panel, id: "faq" }]);
			const warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
			try {
				await writeFile(path, 'throw new Error("Invalid update")');
				await expect
					.poll(() => warnings.mock.calls.flat().join(" "), { timeout: 5000 })
					.toContain("Could not reload host extensions");
				expect(server.runtime.extensionTools).toEqual(["constant", "alpha"]);
				expect(await read()).toMatchObject([{ id: "demo", tool: "alpha" }]);
			} finally {
				warnings.mockRestore();
			}
			await writeFile(path, moduleText("beta"));
			await expect.poll(() => server.runtime.extensionTools).toEqual(["constant", "beta"]);
			expect(await read()).toMatchObject([{ id: "demo", tool: "beta" }]);
			expect(await read(panels)).toMatchObject([{ id: "faq" }, { html: "<p>beta</p>" }]);
			expect(() => server.runtime.reloadExtensions([{ name: "bad", ui: { ...panel, id: "faq" } }])).toThrow(
				/duplicate/i,
			);
			const toolView = { id: "demo", tool: "sample", name: "Sample", pane: "<p>Results</p>" };
			const tool = defineTool({
				name: "sample",
				description: "Example",
				parameters: Type.Object({}),
				async execute() {
					return { output: [] };
				},
			});
			const extension = { name: "one", tools: [tool], toolView };
			for (const name of ["tome-core", "tome-mcp-calendar"]) {
				expect(() => server.runtime.reloadExtensions([{ ...extension, name }])).toThrow(/reserved/i);
			}
			expect(() => server.runtime.reloadExtensions([{ ...extension, tools: [] }])).toThrow(/own/i);
			expect(() =>
				server.runtime.reloadExtensions([{ ...extension, toolView: { ...toolView, id: "changes" } }]),
			).toThrow(/reserved/i);
			expect(() =>
				server.runtime.reloadExtensions([{ ...extension, toolView: { ...toolView, pane: " " } }]),
			).toThrow();
			expect(() =>
				server.runtime.reloadExtensions([
					extension,
					{ name: "two", tools: [{ ...tool, name: "second" }], toolView: { ...toolView, tool: "second" } },
				]),
			).toThrow(/duplicate/i);
			expect(server.runtime.extensionTools).toEqual(["constant", "beta"]);
			expect(await read()).toMatchObject([{ id: "demo", tool: "beta" }]);
			server.runtime.reloadExtensions([]);
			expect(await read()).toEqual([]);
			expect(await read(panels)).toMatchObject([{ id: "faq" }]);
		} finally {
			await server.close();
		}
		const reopened = await createTomeServer({ dataDir, port: 0, webDistDir: null, extensionFiles: [path] });
		try {
			expect(reopened.runtime.extensionTools).toEqual(["beta"]);
		} finally {
			await reopened.close();
		}
	} finally {
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("picks up a second file edit while publishing the startup reload", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-watch-"));
	const path = join(dataDir, "guide.mjs");
	const marker = join(dataDir, "imported");
	const write = (edition: string) =>
		writeFile(
			path,
			`import {writeFileSync} from "node:fs";
			writeFileSync(${JSON.stringify(marker)}, "${edition}");
			export default { name:"guide",ui:{id:"guide",name:"Guide",views:["panel"],html:"${edition}"}};`,
		);
	const edit = async (edition: string) => {
		await write(edition);
		await expect.poll(() => readFile(marker, "utf8"), { timeout: 5000 }).toBe(edition);
	};
	const { init, changeModules } = WorkspaceRuntime.prototype;
	const startup = vi.spyOn(WorkspaceRuntime.prototype, "init").mockImplementationOnce(async function (
		this: WorkspaceRuntime,
		...args
	) {
		await init.apply(this, args);
		await edit("second");
	});
	const reload = vi.spyOn(WorkspaceRuntime.prototype, "changeModules").mockImplementationOnce(async function (
		this: WorkspaceRuntime,
		...args
	) {
		await edit("third");
		await changeModules.apply(this, args);
	});
	try {
		await write("first");
		const server = await createTomeServer({
			dataDir,
			port: 0,
			webDistDir: null,
			extensionFiles: [path],
			watchExtensions: true,
		});
		try {
			await expect.poll(() => server.runtime.views.ui[0]?.html).toBe("third");
		} finally {
			await server.close();
		}
	} finally {
		startup.mockRestore();
		reload.mockRestore();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("installs only host offers, keeps a working revision on a bad update and restores it after restart", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-library-"));
	const file = join(dataDir, "report.mjs");
	const source = (tool: string) =>
		'export default {name:"reports",tools:[{name:"' +
		tool +
		'",description:"Reports",parameters:{type:"object",properties:{}},execute:async()=>({output:[]})}]}';
	await writeFile(file, source("report"));
	const open = () => createTomeServer({ dataDir, port: 0, webDistDir: null, offeredExtensions: [file] });
	let server = await open();
	const request = (body?: unknown) =>
		fetch(`${server.url}/api/host-modules`, {
			method: body ? "POST" : "GET",
			headers: { "x-tome-token": server.token, "content-type": "application/json" },
			body: body ? JSON.stringify(body) : null,
		});
	try {
		expect(server.runtime.extensionTools).toEqual([]);
		const [{ id }] = await (await request()).json();
		const change = (action: string) => request({ action, id });
		expect((await request({ action: "install", id: "no" })).status).toBe(404);
		expect((await change("install")).status).toBe(200);
		expect(server.runtime.extensionTools).toEqual(["report"]);
		await writeFile(file, source("read"));
		expect((await change("update")).status).toBe(400);
		expect(server.runtime.extensionTools).toEqual(["report"]);
		await server.close();
		server = await open();
		expect(server.runtime.extensionTools).toEqual(["report"]);
		await writeFile(file, source("report_v2"));
		expect((await change("update")).status).toBe(200);
		expect(server.runtime.extensionTools).toEqual(["report_v2"]);
		await change("disable");
		expect(server.runtime.extensionTools).toEqual([]);
		expect((await change("update")).status).toBe(409);
		await rm(file);
		expect(await (await request()).json()).toMatchObject([{ installed: true, available: false, update: false }]);
		await change("enable");
		expect(server.runtime.extensionTools).toEqual(["report_v2"]);
		await change("remove");
		expect(await readdir(join(dataDir, "modules"))).toEqual([`${id}.json`]);
		expect(await (await request()).json()).toMatchObject([{ installed: false, enabled: false }]);
		expect(server.runtime.extensionTools).toEqual([]);
		await server.close();
		server = await open();
		expect(server.runtime.extensionTools).toEqual([]);
	} finally {
		await server.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
