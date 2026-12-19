import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, onTestFinished } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

async function library() {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-updates-"));
	const file = join(dataDir, "counter.ts");
	const version = join(dataDir, "version.ts");
	const status = () =>
		writeFile(
			file,
			[
				'import {revision} from "./version.ts";',
				'export default {name:"count",bundle:{apiVersion:1,version:revision},',
				'ui:{id:"count",name:"Count",views:["panel"],html:revision}}',
			].join("\n"),
		);
	await status();
	const write = (n: number) => writeFile(version, `export const revision: string = "${n}"`);
	await write(1);
	const open = () => createTomeServer({ port: 0, dataDir, offeredExtensions: [file], webDistDir: null });
	let host = await open();
	onTestFinished(async () => {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	});
	const request = (path: string, body?: object) =>
		fetch(`${host.url}/api/host-modules${path}`, {
			method: body ? "POST" : "GET",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: body ? JSON.stringify(body) : null,
		});
	const list = async () => (await (await request("")).json())[0];
	const { id } = await list();
	const change = (action: string, sourceRevision?: string) => request("", { id, action, sourceRevision });
	return {
		write,
		file,
		version,
		list,
		change,
		install: async (action = "install") =>
			expect((await change(action, (await list()).sourceRevision)).status).toBe(200),
		history: async () => (await request(`/${id}/history`)).json(),
		route: () => fetch(`${host.url}/api/extensions/report/`, { headers: { "x-tome-token": host.token } }),
		current: () => host.runtime.views.ui[0]?.html,
		files: async () => (await readdir(join(dataDir, "modules"))).filter((name) => name.endsWith(".mjs")),
		bundle: (hash: string) => join(dataDir, "modules", `${id}-${hash}.mjs`),
		restart: async () => {
			await host.close();
			host = await open();
		},
	};
}

it("compiles a changed import, rejects stale builds and restores the reviewed previous bundle offline", async () => {
	const f = await library();
	const first = await f.list();
	await f.install();
	expect(f.current()).toBe("1");
	await f.write(2);
	const next = await f.list();
	expect(next.update).toBe(true);
	await f.write(3);
	expect((await f.change("update", next.sourceRevision)).status).toBe(409);
	const rejected = (await f.history()).at(-1);
	expect(rejected.revision).toBe(next.sourceRevision);
	expect(rejected.version).toBeUndefined();
	await f.write(2);
	expect(f.current()).toBe("1");
	await f.install("update");
	expect(f.current()).toBe("2");
	await rm(f.file);
	await rm(f.version);
	await f.restart();
	const second = await f.list();
	expect(second).toMatchObject({
		available: false,
		version: "2",
		previous: { version: "1", hash: first.sourceRevision },
	});
	expect((await f.change("rollback")).status).toBe(409);
	expect((await f.change("rollback", second.previous.hash)).status).toBe(200);
	expect(f.current()).toBe("1");
	expect((await f.change("rollback", second.previous.hash)).status).toBe(409);
	await f.restart();
	expect(f.current()).toBe("1");
	expect(await f.history()).toMatchObject([
		{ number: 1, action: "install", version: "1", outcome: "applied" },
		{ number: 2, action: "update", outcome: "failed", reason: expect.any(String) },
		{ number: 3, action: "update", version: "2", outcome: "applied" },
		{ number: 4, action: "rollback", version: "1", outcome: "applied" },
	]);
	expect((await f.change("remove")).ok).toBe(true);
	expect(await f.files()).toEqual([]);
	await f.restart();
	expect((await f.history()).at(-1)).toMatchObject({ number: 5, action: "remove" });
	expect((await f.list()).previous).toBeUndefined();
});

it("keeps the last two working revisions after build failure and rejects damaged fallback bytes", async () => {
	const f = await library();
	await f.install();
	for (const n of [2, 3]) {
		await f.write(n);
		await f.install("update");
	}
	expect(await f.files()).toHaveLength(2);
	const { previous, sourceRevision } = await f.list();
	await writeFile(f.version, "export const revision = ;");
	expect(await f.list()).toMatchObject({ available: false, buildError: expect.any(String) });
	expect((await f.change("update", sourceRevision)).ok).toBe(false);
	await writeFile(f.bundle(previous.hash), "export default {name:'corrupt'}");
	expect((await f.change("rollback", previous.hash)).ok).toBe(false);
	expect(f.current()).toBe("3");
	await f.restart();
	expect(f.current()).toBe("3");
	expect((await f.history()).slice(-2)).toMatchObject([{ outcome: "failed" }, { outcome: "failed" }]);
	await f.write(4);
	await f.install("update");
	expect(f.current()).toBe("4");
	expect(await f.files()).toHaveLength(2);
});

it("keeps disabled modules off during rollback and numbers only actual changes across restarts", async () => {
	const f = await library();
	await f.install();
	await f.write(2);
	await f.install("update");
	const { previous } = await f.list();
	expect((await f.change("disable")).ok).toBe(true);
	expect((await f.change("rollback", previous.hash)).ok).toBe(true);
	await f.restart();
	expect(f.current()).toBeUndefined();
	expect((await f.change("enable")).ok).toBe(true);
	expect(f.current()).toBe("1");
	expect((await f.change("enable")).ok).toBe(true);
	expect(await f.history()).toHaveLength(5);
	for (let i = 0; i < 24; i++) {
		expect((await f.change("disable")).ok).toBe(true);
		expect((await f.change("enable")).ok).toBe(true);
	}
	await f.restart();
	const history = await f.history();
	expect(history).toHaveLength(50);
	expect(history[0].number).toBe(4);
	expect(history.at(-1).number).toBe(53);
});

it("builds without executing offers and isolates broken imports from other modules", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-offer-review-"));
	const files = ["broken.mts", "tool.tsx", "peer.ts"].map((name) => join(dir, name));
	const marker = join(dir, "started");
	await writeFile(
		join(dir, "tool.tsx"),
		'import {writeFileSync} from "node:fs";writeFileSync(' +
			JSON.stringify(marker) +
			',"started");export default {name:"tool"}',
	);
	await writeFile(join(dir, "broken.mts"), 'import "./absent.ts";export default {name:"broken"}');
	await writeFile(join(dir, "peer.ts"), 'export default {name:"peer"}');
	const host = await createTomeServer({ port: 0, dataDir: dir, offeredExtensions: files, webDistDir: null });
	onTestFinished(async () => {
		await host.close();
		await rm(dir, { recursive: true, force: true });
	});
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const url = `${host.url}/api/host-modules`;
	const inspect = async () => (await fetch(url, { headers })).json();
	const [offers, simultaneous] = await Promise.all([inspect(), inspect()]);
	expect(simultaneous).toEqual(offers);
	expect(offers).toMatchObject([
		{ available: false, buildError: expect.any(String) },
		{ available: true },
		{ available: true },
	]);
	expect(await readdir(dir)).not.toContain("started");
	const { id, sourceRevision } = offers[1];
	const install = async (body: object) =>
		fetch(url, { headers, method: "POST", body: JSON.stringify({ id, action: "install", ...body }) });
	expect((await install({})).status).toBe(409);
	expect(await readdir(dir)).not.toContain("started");
	expect((await install({ sourceRevision })).ok).toBe(true);
	expect(await readdir(dir)).toContain("started");
	await writeFile(join(dir, "absent.ts"), "export const value:number=1;");
	expect((await inspect())[0]).toMatchObject({ available: true });
	expect((await fetch(`${url}/${"0".repeat(64)}/history`, { headers })).status).toBe(404);
});

it("loads a workspace plugin as a host route and a panel outside a checkout", async () => {
	const f = await library();
	await writeFile(
		f.file,
		[
			'import { definePlugin } from "@tome/server/v1";',
			'export default definePlugin({name:"report",version:"1",',
			'agent:{ui:{id:"report",name:"Report",views:["panel"],html:"<p>Ready</p>"}},',
			'start(){return {handle({res}){res.end("ok");return true}}}',
			"});",
		].join("\n"),
	);
	expect((await f.list()).buildError).toBeUndefined();
	await f.install();
	expect(f.current()).toBe("<p>Ready</p>");
	expect(await (await f.route()).text()).toBe("ok");
	await f.restart();
	expect(await (await f.route()).text()).toBe("ok");
	await f.change("disable");
	expect(f.current()).toBeUndefined();
	expect((await f.route()).status).toBe(404);
});
