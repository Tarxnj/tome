import { bundleContract, trackedAgent } from "../../../src/extensions/extension-bundle.js";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fork } from "node:child_process";
import { connectHostObjects } from "../../support/host-objects.js";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { expect, it, onTestFinished, vi } from "vitest";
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
	async function offer(version: string, options = "", execute = "", cancel = "") {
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
					tools:[{name:"check_total",parameters:{type:"object",properties:{}},description:version,${cancel}async execute(){${execute} return {output:[{type:"text",text:version}]}}}],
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

async function startCheck(f: Awaited<ReturnType<typeof fixture>>) {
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
	return chat;
}

it.each(["plain", "versioned"])("keeps class methods and private state on a %s tool", async (kind) => {
	const f = await fixture();
	await writeFile(
		f.file,
		`
		import { writeFileSync } from "node:fs";
		class Total {
			name = "check_total";
			description = "Check the total";
			parameters = {type: "object", properties: { amount: { type: "number" } }};
			#sum = 12;
			prepareArguments() { return { amount: this.#sum }; }
			async execute({ amount }) {
				writeFileSync(${JSON.stringify(f.log)}, String(amount + this.#sum));
				return { output: [] };
			}
		}
		export default { name: "summary", tools: [new Total()],
			${kind === "versioned" ? 'bundle: {apiVersion: 1, version: "1"}' : ""}
		};
		`,
	);
	expect((await f.change("install")).ok).toBe(true);
	const chat = await startCheck(f);
	await expect.poll(() => f.host.runtime.isChannelRunning(chat.id), { timeout: 6000 }).toBe(false);
	expect(await readFile(f.log, "utf8").catch(() => "not called")).toBe("24");
});

it.each(["saving", "waiting"])("cancels a parked bundle tool with its saved checkpoint while %s", async (phase) => {
	const f = await fixture();
	await f.offer(
		"1",
		"",
		'return {kind:"sleep",signals:[{signal:"proceed",key:"1"}],checkpoint:{resource:"invoice-1"}};',
		`async cancel(_args, api) { writeFileSync(${JSON.stringify(f.log)},api.checkpoint.resource); },`,
	);
	expect((await f.change("install")).ok).toBe(true);
	const release = Promise.withResolvers<void>();
	const store = f.host.runtime.store;
	const put = store.putMemo.bind(store);
	const save = vi.spyOn(store, "putMemo").mockImplementation(async (key, value, options) => {
		const saved = await put(key, value, options);
		if (phase === "saving" && saved && typeof saved === "object" && "kind" in saved && saved.kind === "park_sleep")
			await release.promise;
		return saved;
	});
	try {
		const chat = await startCheck(f);
		await expect
			.poll(
				() =>
					f.host.db.sqlite.get("SELECT 1 FROM tome_memos WHERE json_extract(value_json,'$.kind') = 'park_sleep'"),
				{ timeout: 6000 },
			)
			.toBeDefined();
		await f.host.runtime.stopChannel(chat.id);
	} finally {
		release.resolve();
		save.mockRestore();
	}
	await expect
		.poll(async () => existsSync(f.log) && (await readFile(f.log, "utf8")), { timeout: 6000 })
		.toBe("invoice-1");
});

it("lets an active host tool finish before disposing its service", async () => {
	const f = await fixture();
	await f.offer(
		"1",
		"",
		`writeFileSync(${JSON.stringify(f.waiting)},"");while(!existsSync(${JSON.stringify(f.release)})) await delay(10);`,
	);
	expect((await f.change("install")).ok).toBe(true);
	const chat = await startCheck(f);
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

it.each(["plain", "versioned"])("does not start a tool selected before its %s module was disabled", async (kind) => {
	const f = await fixture();
	const execute = `writeFileSync(${JSON.stringify(f.waiting)}, "executed");`;
	if (kind === "versioned") await f.offer("1", "", execute);
	else
		await writeFile(
			f.file,
			`import {writeFileSync} from "node:fs";
			export default {name:"summary",tools:[{name:"check_total", description:"Check", parameters:{type:"object"},
				async execute(){ ${execute} return {output:[]}; }}]};`,
		);
	expect((await f.change("install")).ok).toBe(true);
	const claimed = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const store = f.host.runtime.store;
	const put = store.putMemo.bind(store);
	const save = vi.spyOn(store, "putMemo").mockImplementation(async (key, value, options) => {
		const saved = await put(key, value, options);
		if (key.startsWith("tool-started:")) {
			claimed.resolve();
			await release.promise;
		}
		return saved;
	});
	try {
		const chat = await startCheck(f);
		await claimed.promise;
		expect((await f.change("disable")).ok).toBe(true);
		expect(f.host.runtime.extensionTools).toEqual([]);
		release.resolve();
		await expect.poll(() => f.host.runtime.isChannelRunning(chat.id), { timeout: 6000 }).toBe(false);
		expect(existsSync(f.waiting)).toBe(false);
		const result = await f.host.runtime.getChannelDetail(chat.id);
		expect(result?.messages.flatMap((message) => message.toolCalls ?? [])).toMatchObject([
			{ name: "check_total", status: "error" },
		]);
	} finally {
		release.resolve();
		save.mockRestore();
	}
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
	40_000,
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

it("keeps the installed bundle when a delayed removal targets an older selection", async () => {
	const f = await fixture();
	await f.offer("1");
	expect((await f.change("install")).ok).toBe(true);
	const { lastChange } = await f.list();
	await f.offer("2");
	expect((await f.change("update")).ok).toBe(true);
	await f.restart();
	await f.offer("3");
	const { sourceRevision, previous } = await f.list();
	for (const action of ["remove", "enable", "disable", "update", "rollback"]) {
		const revision = action === "rollback" ? previous.hash : sourceRevision;
		expect((await f.change(action, { lastChange, sourceRevision: revision })).status, action).toBe(409);
	}
	expect(await (await f.route()).text()).toBe("2");
	const current = await f.list();
	expect(current.previous.version).toBe("1");
	expect(current.lastChange).toBe(lastChange + 1);
	expect((await f.change("remove", { lastChange: current.lastChange })).ok).toBe(true);
	expect((await f.change("install", { lastChange: 0, sourceRevision })).status).toBe(409);
	expect((await f.route()).status).toBe(404);
});

it("rejects a plain tool with no implementation before replacing a working offer", async () => {
	const f = await fixture();
	await writeFile(
		f.file,
		'export default {name:"report", ui:{id:"report",name:"Report",views:["panel"],html:"Working"}}',
	);
	expect((await f.change("install")).ok).toBe(true);
	await writeFile(
		f.file,
		'export default {name:"report",tools:[{name:"report",description:"Report",parameters:{type:"object"}}]}',
	);
	expect((await f.change("update")).status).toBe(400);
	expect((await f.views()).ui).toMatchObject([{ html: "Working" }]);
});

it("rejects malformed tool metadata before publishing an update", async () => {
	const f = await fixture();
	await f.offer("1");
	expect((await f.change("install")).ok).toBe(true);
	const valid = { name: "total", description: "Total", parameters: { type: "object" } };
	for (const invalid of [
		{ name: 7 },
		{ name: " " },
		{ description: null },
		{ parameters: null },
		{ parameters: "object" },
	]) {
		const tool = JSON.stringify({ ...valid, ...invalid });
		await writeFile(
			f.file,
			`export default {name:"summary",bundle:{apiVersion:1,version:"2"},
			tools:[{...${tool},async execute(){return {output:[]}}}]}`,
		);
		const result = await f.change("update");
		expect(result.status, tool).toBe(400);
		expect(await result.text()).toContain("Invalid tool");
		expect(f.host.runtime.extensionTools).toEqual(["check_total"]);
		expect(await (await f.route()).text()).toBe("1");
	}
});

it("rejects incomplete host declarations, invalid tools and mismatched module identities without replacing working tools", async () => {
	const f = await fixture();
	for (const invalid of [
		{ apiVersion: 1, agent: { name: "summary" } },
		{ version: "1", agent: { name: "summary" } },
		{ apiVersion: 1, version: "1", requires: ["phone"] },
		{ apiVersion: 1, version: "1", agent: { name: "other" } },
		{ apiVersion: 1, version: "1", start: false },
		{ apiVersion: 1, version: "1", tools: [{ name: "lost" }] },
		{ bundle: { apiVersion: 1, version: "1" }, tools: [{ name: "incomplete" }] },
	]) {
		await writeFile(f.file, `export default ${JSON.stringify({ name: "summary", ...invalid })}`);
		const failed = await f.change("install");
		expect(failed.status, JSON.stringify(invalid)).toBe(400);
		expect((await f.list()).installed).toBe(false);
	}
	await f.offer("1");
	expect((await f.change("install")).status).toBe(200);
	await writeFile(f.file, 'export default {name:"other",bundle:{apiVersion:1,version:"2"}}');
	const changed = await f.change("update");
	expect(changed.status).toBe(400);
	expect(await changed.text()).toContain("identity");
	expect(await (await f.route()).text()).toBe("1");
});

it("refuses shared fixed and offered paths and requires a versioned file to be an offer", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-module-source-"));
	const file = join(dir, "bundle.mjs");
	const options = { dataDir: dir, port: 0, webDistDir: null };
	try {
		await writeFile(file, 'export default {name:"report",bundle:{apiVersion:1,version:"1"}}');
		await expect(createTomeServer({ ...options, extensionFiles: [file], offeredExtensions: [file] })).rejects.toThrow(
			/separate/,
		);
		await expect(createTomeServer({ ...options, extensionFiles: [file] })).rejects.toThrow(/offer-extension/);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("includes a tool's caller restriction in its worker contract even when declared by a class getter", () => {
	function contribution(allowed: "tools" | "model") {
		class Query {
			name = "inventory";
			description = "Read the inventory";
			parameters = { type: "object" };
			get callers() {
				return [allowed];
			}
			async execute() {
				return { output: [] };
			}
		}
		return { name: "inventory", bundle: { apiVersion: 1, version: "1" }, tools: [new Query()] } as const;
	}
	const restricted = contribution("tools");
	const tracked = trackedAgent(restricted, (run) => run());
	expect(bundleContract([restricted])).not.toEqual(bundleContract([contribution("model")]));
	expect(tracked.tools?.[0]?.callers).toEqual(["tools"]);
	expect(bundleContract([tracked])).toEqual(bundleContract([restricted]));
});

it("keeps a live file service active across a rejected update, restart, rollback and removal", async () => {
	const { Type } = await import("typebox");
	const { defineObject, openObject } = await import("@tome/kit/objects");
	const f = await fixture();
	const contract = defineObject({
		name: "summary.live",
		fields: { version: { value: Type.String() } },
		version: 1,
		key: Type.Null(),
		view: Type.String(),
		methods: {},
	});
	const install = async (version: string, action: string, duplicate = false) => {
		await f.offer(
			version,
			`const service={contract:${JSON.stringify(contract)},canRead:async()=>true,canMember:async(_principal,_key,member)=>member.name==="version",bind(){return {readMember:async()=>version,read:async()=>version,change:async()=>{},close:async()=>{}}}};return {objects:[service${duplicate ? ",service" : ""}]};`,
		);
		return f.change(action);
	};
	const open = async () => {
		const client = await connectHostObjects(f.host);
		onTestFinished(() => client.close());
		return openObject(client, contract, null);
	};
	await f.offer("0", "return {objects:[{}]};");
	const invalid = await f.change("install");
	expect(invalid.status).toBe(400);
	expect(await invalid.text()).toContain("Invalid object service");
	const first = await install("1", "install");
	expect(await first.text()).not.toContain("A bundle service needs");
	expect(first.ok).toBe(true);
	let view = await open();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: "1" });
	const channel = await connectHostObjects(f.host);
	try {
		const ref = await channel.call({
			op: "observe",
			type: contract.name,
			version: 1,
			key: null,
			member: { kind: "field", name: "version" },
		});
		expect(typeof ref).toBe("string");
	} finally {
		channel.close();
	}
	expect((await install("2", "update", true)).ok).toBe(false);
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: "1" });
	expect((await install("3", "update")).ok).toBe(true);
	await expect.poll(() => view.getSnapshot()).toEqual({ status: "ready", value: "3" });
	await view.release();
	await f.restart();
	view = await open();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: "3" });
	expect((await f.change("rollback", { sourceRevision: (await f.list()).previous.hash })).ok).toBe(true);
	await expect.poll(() => view.getSnapshot()).toEqual({ status: "ready", value: "1" });
	expect((await f.change("remove")).ok).toBe(true);
	await expect.poll(() => view.getSnapshot().status).not.toBe("ready");
	await expect(open()).rejects.toThrow();
});

it.each(["bundle", "context"])(
	"checks plain module declarations alongside a %s plugin before switching an idle worker pool",
	async (kind) => {
		const dataDir = await mkdtemp(join(tmpdir(), "tome-approval-check-"));
		const offer = join(dataDir, "guide.mjs");
		const fixed = join(dataDir, "policy.mjs");
		await writeFile(fixed, 'export default {name:"policy",approvalPolicy:()=>undefined}');
		const host = await createTomeServer({
			port: 0,
			dataDir,
			webDistDir: null,
			sessionWorkers: true,
			extensionFiles: [fixed],
			offeredExtensions: [offer],
		});
		const url = `${host.url}/api/host-modules`;
		const headers = { "x-tome-token": host.token, "content-type": "application/json" };
		async function change(action: string, version: string) {
			const contents =
				kind === "bundle"
					? `bundle:{apiVersion:1, version:"${version}"}`
					: `tools:[{name:"read_guide", description:"Read guide ${version}",parameters:{type:"object",properties:{}},execute:async()=>({output:[]})}],contextSource:{tool:"read_guide",list:()=>[],read:()=>undefined}`;
			await writeFile(offer, `export default {name:"guide",${contents}}`);
			const [{ id, sourceRevision }] = await (await fetch(url, { headers })).json();
			return fetch(url, { method: "POST", headers, body: JSON.stringify({ action, id, sourceRevision }) });
		}
		try {
			const installed = await change("install", "1");
			expect(installed.status, await installed.text()).toBe(200);
			await writeFile(fixed, 'export default {name:"policy"}');
			expect((await change("update", "2")).status).toBe(400);
			if (kind === "bundle") expect(host.runtime.views.bundles).toEqual([{ name: "guide", version: "1" }]);
			else expect(host.runtime.extensionTools).toContain("read_guide");
			await writeFile(fixed, 'export default {name:"policy",approvalPolicy:()=>undefined}');
			expect((await change("update", "2")).status).toBe(200);
			if (kind === "bundle") expect(host.runtime.views.bundles).toEqual([{ name: "guide", version: "2" }]);
			else expect(host.runtime.extensionTools).toContain("read_guide");
		} finally {
			await host.close();
			await rm(dataDir, { recursive: true, force: true });
		}
	},
	45_000,
);

it("reports the saved decision and running host revision independently after a rejected update and restart", async () => {
	const f = await fixture();
	const status = async () => {
		const result = await fetch(`${f.host.url}/api/host-modules/status`, {
			headers: { "x-tome-token": f.host.token },
		});
		expect(result.status).toBe(200);
		return (await result.json())[0];
	};
	await f.offer("1");
	expect((await f.change("install")).ok).toBe(true);
	const { revision: selected } = await f.list();
	expect(await status()).toMatchObject({ selected, active: selected, decision: { state: "settled" }, workers: [] });
	await f.offer("2", 'throw Error("private");');
	const rejected = (await f.list()).sourceRevision;
	expect((await f.change("update")).ok).toBe(false);
	await f.restart();
	const stale = await status();
	expect(stale).toMatchObject({ selected, active: selected, decision: { state: "rejected", revision: rejected } });
	expect(JSON.stringify(stale)).not.toContain("private");
	expect(await (await f.route()).text()).toBe("1");
	await f.offer("3");
	expect((await f.change("update")).ok).toBe(true);
	const next = (await f.list()).revision;
	expect(next).not.toBe(selected);
	expect(await status()).toMatchObject({ selected: next, active: next, decision: { state: "settled" } });
	expect(await (await f.route()).text()).toBe("3");
	expect((await f.change("disable")).ok).toBe(true);
	expect(await status()).toMatchObject({ selected: next, active: null });
});
