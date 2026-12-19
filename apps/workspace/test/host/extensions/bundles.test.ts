import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fork } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { expect, it, onTestFinished } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

async function fixture(sharing = false, reserved = false) {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-bundle-"));
	const file = join(dataDir, "summary.mjs");
	const log = join(dataDir, "closed");
	const release = join(dataDir, "release");
	const waiting = join(dataDir, "waiting");
	const open = () =>
		createTomeServer({
			port: 0,
			dataDir,
			webDistDir: null,
			offeredExtensions: [file],
			...(reserved ? { appExtensions: [{ name: "summary" }] } : {}),
			...(sharing ? { phone: { origin: "https://team.example", port: 0, sharing: true } } : {}),
		});
	let server = await open();
	onTestFinished(async () => {
		await writeFile(release, "");
		await server.close();
		await rm(dataDir, { recursive: true, force: true });
	});
	const request = (url: string, body?: object) =>
		fetch(server.url + url, {
			headers: { "x-tome-token": server.token, "content-type": "application/json" },
			method: body ? "POST" : "GET",
			body: body ? JSON.stringify(body) : null,
		});
	const list = async () => (await (await request("/api/host-modules")).json())[0];
	const { id } = await list();
	async function offer(version: string, options = "", execute = "") {
		await writeFile(join(dataDir, "version.ts"), `export const version: string = ${JSON.stringify(version)}`);
		await build({
			stdin: {
				loader: "ts",
				resolveDir: dataDir,
				contents: `
				import {version} from "./version.ts";
				import {appendFileSync,existsSync,writeFileSync} from "node:fs";
				import {setTimeout as delay} from "node:timers/promises";
				export default {
					name:"summary",
					tools:[{name:"check_total",parameters:{type:"object",properties:{}},description:version,async execute(){${execute} return {output:[{type:"text",text:version}]}}}],
					ui:{id:"summary",name:"Summary",views:["panel"],html:version},
					toolView:{id:"summary",tool:"check_total",name:"Summary",card:version},
					bundle:{apiVersion:1,version,start() {
						${options}
						return {
							async handle({url,res}) {
								if (url.searchParams.has("wait")) {
									writeFileSync(${JSON.stringify(waiting)},"");
									while(!existsSync(${JSON.stringify(release)})) await delay(10);
								}
								res.end(version);
								return true;
							},
							close(){appendFileSync(${JSON.stringify(log)}, version+"\\n")}
						}
					}}
				};`,
			},
			bundle: true,
			format: "esm",
			platform: "node",
			outfile: file,
		});
	}
	return {
		offer,
		file,
		list,
		log,
		dataDir,
		waiting,
		release,
		stop: () => server.close(),
		get host() {
			return server;
		},
		change: (action: string, extra = {}) => request("/api/host-modules", { id, action, ...extra }),
		views: async () => (await request("/api/extension-views")).json(),
		route: (query = "") => request(`/api/extensions/summary${query}`),
		async restart() {
			await server.close();
			server = await open();
		},
	};
}

it("publishes a bundled service, tool card and panel together while old requests drain", async () => {
	const f = await fixture();
	await f.offer("1");
	expect((await f.change("install")).status).toBe(200);
	expect(await (await f.route()).text()).toBe("1");
	const first = await f.views();
	expect(first).toMatchObject({
		ui: [{ html: "1" }],
		tools: [{ card: "1" }],
		bundles: [{ name: "summary", version: "1" }],
	});
	const old = f.route("?wait");
	await expect.poll(() => existsSync(f.waiting)).toBe(true);
	await f.offer("2");
	const update = f.change("update");
	try {
		await expect.poll(async () => (await f.views()).ui[0]?.html).toBe("2");
		expect(await (await f.route()).text()).toBe("2");
		expect(existsSync(f.log)).toBe(false);
	} finally {
		await writeFile(f.release, "");
	}
	expect(await (await old).text()).toBe("1");
	expect((await update).status).toBe(200);
	expect(await readFile(f.log, "utf8")).toBe("1\n");
	const second = await f.views();
	expect(second.revision).not.toBe(first.revision);
	expect(second).toMatchObject({
		ui: [{ html: "2" }],
		tools: [{ card: "2" }],
		bundles: [{ name: "summary", version: "2" }],
	});
	await rm(f.file);
	await f.restart();
	expect(await f.views()).toEqual(second);
	expect(await (await f.route()).text()).toBe("2");
	expect((await f.change("disable")).ok).toBe(true);
	expect((await f.route()).status).toBe(404);
	expect(await f.views()).toMatchObject({ ui: [], tools: [], bundles: [] });
	expect((await f.change("enable")).ok).toBe(true);
	expect(await f.views()).toEqual(second);
	expect((await f.change("remove")).ok).toBe(true);
	expect(await readdir(join(f.dataDir, "modules"))).toEqual([`${(await f.list()).id}.json`]);
	expect(await f.list()).toMatchObject({ enabled: false, installed: false });
	expect((await f.list()).previous).toBeUndefined();
});

it("lets an active host tool finish before disposing its service", async () => {
	const f = await fixture();
	await f.offer(
		"1",
		"",
		`writeFileSync(${JSON.stringify(f.waiting)},"");while(!existsSync(${JSON.stringify(f.release)})) await delay(10);`,
	);
	expect((await f.change("install")).ok).toBe(true);
	const provider = fauxProvider();
	f.host.auth.models.setProvider(provider.provider);
	const agentId = "agent-tome";
	await f.host.db.updateSettings({
		defaultProvider: provider.getModel().provider,
		defaultModel: provider.getModel().id,
	});
	await f.host.db.updateAgent(agentId, { enabledTools: ["check_total"] });
	const chat = await f.host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("check_total", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage("Ready"),
	]);
	await f.host.runtime.sendMessage(chat.id, { content: "Check the total." });
	await expect.poll(() => existsSync(f.waiting), { timeout: 6000 }).toBe(true);
	const disable = f.change("disable");
	try {
		await expect.poll(() => f.host.runtime.extensionTools).toEqual([]);
		expect(existsSync(f.log)).toBe(false);
		expect((await f.change("enable")).status).toBe(409);
	} finally {
		await writeFile(f.release, "");
	}
	expect((await disable).ok).toBe(true);
	expect(await readFile(f.log, "utf8")).toBe("1\n");
	await expect
		.poll(async () => (await f.host.runtime.getChannelDetail(chat.id))?.messages.at(-1)?.content, { timeout: 6000 })
		.toBe("Ready");
});

it("skips installed code when the module manager is disabled and keeps the saved selection", async () => {
	const f = await fixture();
	await f.offer("1");
	expect((await f.change("install")).ok).toBe(true);
	await f.stop();
	const host = await createTomeServer({
		port: 0,
		webDistDir: null,
		dataDir: f.dataDir,
		offeredExtensions: [f.file],
		disabledApps: ["modules"],
	});
	try {
		expect(host.runtime.extensionTools).toEqual([]);
		expect(host.runtime.views.bundles).toEqual([]);
	} finally {
		await host.close();
	}
	await f.restart();
	expect(await (await f.route()).text()).toBe("1");
});

it.each(["staged", "committed"])(
	"restores only the selected extension when killed at %s",
	async (point) => {
		const f = await fixture();
		await f.offer("1");
		expect((await f.change("install")).ok).toBe(true);
		await f.stop();
		await f.offer(
			"2",
			point === "staged" ? 'if(process.env.HOLD_BUNDLE){process.send("staged");return new Promise(()=>{});}' : "",
		);
		const child = fork(new URL("../fixtures/bundle-host.mjs", import.meta.url), [f.dataDir, f.file], {
			execArgv: ["--import", "tsx"],
			env: { ...process.env, HOLD_BUNDLE: "1" },
		});
		const stopped = once(child, "exit");
		try {
			const [message] = await Promise.race([once(child, "message"), stopped]);
			expect(message).toBe(point);
		} finally {
			child.kill("SIGKILL");
			await stopped;
		}
		await f.restart();
		const version = point === "staged" ? "1" : "2";
		expect(await (await f.route()).text()).toBe(version);
		expect((await f.views()).bundles).toEqual([{ name: "summary", version }]);
		const saved = await f.list();
		const files = await readdir(join(f.dataDir, "modules"));
		expect(files).toHaveLength(point === "staged" ? 2 : 3);
		expect(saved.lastChange).toBe(point === "staged" ? 1 : 2);
		if (point === "committed") {
			expect(saved.previous.version).toBe("1");
			expect((await f.change("rollback", { sourceRevision: saved.previous.hash })).ok).toBe(true);
			expect(await (await f.route()).text()).toBe("1");
		} else expect(saved.previous).toBeUndefined();
	},
	20000,
);

it("keeps the old service and closes the candidate when the pointer write fails", async () => {
	const f = await fixture();
	await f.offer("1");
	expect((await f.change("install")).ok).toBe(true);
	const { id } = await f.list();
	await f.offer("2");
	await writeFile(join(f.dataDir, "modules", `${id}.json.tmp`), "interrupted");
	expect((await f.change("update")).status).toBe(400);
	expect(await (await f.route()).text()).toBe("1");
	expect(await readFile(f.log, "utf8")).toBe("2\n");
	await f.restart();
	expect(await (await f.route()).text()).toBe("1");
	expect((await f.change("update")).status).toBe(200);
	expect(await (await f.route()).text()).toBe("2");
});

it("imports a reviewed file once, creates fresh service state on each enable and checks the bytes again", async () => {
	const f = await fixture();
	const imports = join(f.dataDir, "imports");
	await writeFile(
		f.file,
		`import {appendFileSync} from "node:fs";
		appendFileSync(${JSON.stringify(imports)},"imported");
		export default function(){
			let calls=0;
			return {name:"summary",bundle:{apiVersion:1,version:"1",start(){
				return {handle({res}){res.end(String(++calls));return true}};
			}}};
		}`,
	);
	expect((await f.change("install")).ok).toBe(true);
	for (let i = 0; i < 4; i++) {
		expect(await (await f.route()).text()).toBe("1");
		expect(await (await f.route()).text()).toBe("2");
		expect((await f.change("disable")).ok).toBe(true);
		expect((await f.change("enable")).ok).toBe(true);
	}
	expect(await readFile(imports, "utf8")).toBe("imported");
	expect((await f.change("disable")).ok).toBe(true);
	const { id, sourceRevision } = await f.list();
	await writeFile(join(f.dataDir, "modules", `${id}-${sourceRevision}.mjs`), "export default {name:'unexpected'}");
	expect((await f.change("enable")).status).toBe(400);
	expect((await f.route()).status).toBe(404);
});

it("rejects a resource bundle under a name already claimed by the host", async () => {
	const f = await fixture(false, true);
	await f.offer("1", "return {resources:{list:async()=>[],read:async()=>''}};");
	const result = await f.change("install");
	expect(result.status).toBe(400);
	expect(await result.text()).toContain("belongs to a host service");
	expect((await f.list()).installed).toBe(false);
});

it("rejects incompatible bundles and disposes services with invalid resource contracts", async () => {
	const f = await fixture();
	await f.offer("1", "return {};");
	expect((await f.change("install")).status).toBe(400);
	for (const bundle of [
		{ apiVersion: 2, version: "1" },
		{ apiVersion: 1, version: "" },
		{ apiVersion: 1, version: "1", start: "service" },
	]) {
		await writeFile(f.file, `export default ${JSON.stringify({ name: "summary", bundle })}`);
		expect((await f.change("install")).status).toBe(400);
	}
	await f.offer(
		"1",
		`return {handle(){return true},resources:{},close(){writeFileSync(${JSON.stringify(f.log)},"closed")}};`,
	);
	expect((await f.change("install")).status).toBe(400);
	expect(await readFile(f.log, "utf8")).toBe("closed");
	expect((await f.list()).installed).toBe(false);
	expect((await f.route()).status).toBe(404);
	expect(await readdir(join(f.dataDir, "modules"))).toEqual([`${(await f.list()).id}.json`]);
	expect(await f.list()).toMatchObject({ enabled: false, installed: false });
	expect((await f.list()).previous).toBeUndefined();
});

it("rejects stale approvals, duplicate versions and failed starts without advancing the active bundle", async () => {
	const f = await fixture();
	await f.offer("1");
	expect((await f.change("install")).ok).toBe(true);
	const first = await f.views();
	await f.offer("1", "void 1;");
	await writeFile(f.file, `${await readFile(f.file, "utf8")}\n`);
	expect((await f.change("update")).status).toBe(400);
	await f.offer("2");
	const { sourceRevision } = await f.list();
	await f.offer("3", 'throw new Error("service unavailable")');
	expect((await f.change("update", { sourceRevision })).status).toBe(409);
	expect(await (await f.change("update")).text()).toContain("service unavailable");
	expect(await f.views()).toEqual(first);
	expect(await (await f.route()).text()).toBe("1");
	await f.restart();
	expect(await f.views()).toEqual(first);
});

it("updates, restores and unloads a shared resource together with the bundle", async () => {
	const f = await fixture(true);
	const chat = await f.host.runtime.createChannel({ agentId: "agent-tome" });
	const items = async () =>
		(
			await (
				await fetch(`${f.host.url}/api/channels/${chat.id}/sharing`, {
					headers: { "x-tome-token": f.host.token },
				})
			).json()
		).resources ?? [];
	const service = 'return {resources:{async list(){return [{id:"sum",title:version}]},async read(){return version}}};';
	await f.offer("1", service);
	expect((await f.change("install")).status).toBe(200);
	expect(await items()).toMatchObject([{ extension: "summary", title: "1" }]);
	await f.offer("2", service);
	expect((await f.change("update")).status).toBe(200);
	expect(await items()).toMatchObject([{ title: "2" }]);
	await f.offer("3", "return {resources:{list:42}};");
	expect((await f.change("update")).status).toBe(400);
	expect(await items()).toMatchObject([{ title: "2" }]);
	expect((await f.change("rollback", { sourceRevision: (await f.list()).previous.hash })).status).toBe(200);
	expect(await items()).toMatchObject([{ title: "1" }]);
	await f.restart();
	expect(await items()).toMatchObject([{ title: "1" }]);
	expect((await f.change("disable")).status).toBe(200);
	expect(await items()).toEqual([]);
});
