import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { useChatHost } from "../../support/chat-host.js";
import { toolTurn } from "../../support/tool-turn.js";
import { ModuleStore } from "../../../src/extensions/module-store.js";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { launchLocalSession, type SessionLauncher, type SessionProcess } from "../../../src/workers/session-workers.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function library(importPath = "./version.ts", workers: boolean | SessionLauncher = false) {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-updates-"));
	const file = join(dataDir, "counter.ts");
	const version = join(dataDir, "version.ts");
	const status = () =>
		writeFile(
			file,
			[
				`import {revision} from ${JSON.stringify(importPath)};`,
				'export default {name:"count",bundle:{apiVersion:1,version:revision},',
				'ui:{id:"count",name:"Count",views:["panel"],html:revision}}',
			].join("\n"),
		);
	await status();
	const write = (n: number) => writeFile(version, `export const revision: string = "${n}"`);
	await write(1);
	const open = () =>
		createTomeServer({
			port: 0,
			dataDir,
			offeredExtensions: [file],
			webDistDir: null,
			...(typeof workers === "function"
				? {
						appExtensions: [
							{ name: "observer", apiVersion: 1, version: "1", start: () => ({}), launchSession: workers },
						],
					}
				: { sessionWorkers: workers }),
		});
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
		get host() {
			return host;
		},
		write,
		file,
		version,
		list,
		change,
		install: async (action = "install") => {
			const result = await change(action, (await list()).sourceRevision);
			expect(result.status, await result.text()).toBe(200);
		},
		history: async () => (await request(`/${id}/history`)).json(),
		status: async () => (await (await request("/status")).json())[0],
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

it("rejects a helper edited during compilation and requires a fresh review", async () => {
	const f = await library("./version.js");
	await f.install();
	const marker = join(dirname(f.file), "ran");
	const draft = `import { writeFileSync } from "node:fs";
		writeFileSync(${JSON.stringify(marker)}, "ran");
		export const revision = "2";`;
	await writeFile(f.version, draft);
	const reviewed = await f.list();
	const helper = fs.realpathSync.native(f.version);
	const read = fs.readFileSync;
	const edit = vi.spyOn(fs, "readFileSync").mockImplementation((file, options) => {
		const bytes = read(file, options);
		if (file === helper && bytes === draft) fs.writeFileSync(helper, 'export const revision = "3"');
		return bytes;
	});
	try {
		syncBuiltinESMExports();
		const response = await f.change("update", reviewed.sourceRevision);
		expect(response.status, await response.text()).toBe(409);
	} finally {
		edit.mockRestore();
		syncBuiltinESMExports();
	}
	expect(f.current()).toBe("1");
	expect((await f.history()).at(-1)).toMatchObject({
		outcome: "failed",
		revision: reviewed.sourceRevision,
		reason: "Source changed after review.",
	});
	await f.restart();
	expect(f.current()).toBe("1");
	expect(fs.existsSync(marker)).toBe(false);
	await f.install("update");
	expect(f.current()).toBe("3");
});

it("rechecks which helper an import resolves to before installing and after restart", async () => {
	const f = await library("./version.js");
	const first = await f.list();
	const exact = join(dirname(f.file), "version.js");
	await writeFile(exact, 'export const revision = "2"');
	expect((await f.change("install", first.sourceRevision)).status).toBe(409);
	await f.install();
	expect(f.current()).toBe("2");
	await rm(exact);
	await f.restart();
	expect(await f.list()).toMatchObject({ available: true, update: true, sourceRevision: first.sourceRevision });
	await f.install("update");
	expect(f.current()).toBe("1");
	await writeFile(exact, 'export const revision = "3"');
	await f.restart();
	expect(await f.list()).toMatchObject({ available: true, update: true });
	await f.install("update");
	expect(f.current()).toBe("3");
});

it("rechecks package side effects before approval, after restart and after rollback", async () => {
	const f = await library();
	const dir = dirname(f.file);
	const manifest = join(dir, "package.json");
	await writeFile(f.version, 'export let revision = "1"; export function register(){ revision = "2" }');
	await writeFile(join(dir, "register.ts"), 'import {register} from "./version.ts"; register()');
	await writeFile(f.file, `import "./register.ts";\n${await readFile(f.file, "utf8")}`);
	await writeFile(manifest, '{"sideEffects":true}');
	const withRegistration = await f.list();
	await writeFile(manifest, '{"sideEffects":false}');
	expect((await f.change("install", withRegistration.sourceRevision)).status).toBe(409);
	const withoutRegistration = await f.list();
	await f.install();
	expect(f.current()).toBe("1");
	await rm(manifest);
	await f.restart();
	expect(await f.list()).toMatchObject({ update: true, sourceRevision: withRegistration.sourceRevision });
	await f.install("update");
	expect(f.current()).toBe("2");
	expect((await f.change("rollback", withoutRegistration.sourceRevision)).status).toBe(200);
	await writeFile(manifest, '{"sideEffects":false}');
	await f.restart();
	expect(f.current()).toBe("1");
	expect(await f.list()).toMatchObject({ update: false, sourceRevision: withoutRegistration.sourceRevision });
});

it.skipIf(process.platform === "win32")("rechecks an offered path replaced by a link before approval", async () => {
	const f = await library();
	const dir = dirname(f.file);
	await rename(f.file, join(dir, "old.ts"));
	await symlink("old.ts", f.file);
	const first = await f.list();
	await writeFile(
		join(dir, "next.ts"),
		'export default {name:"count",ui:{id:"count",name:"Count",views:["panel"],html:"2"}}',
	);
	await rm(f.file);
	await symlink("next.ts", f.file);
	expect((await f.change("install", first.sourceRevision)).status).toBe(409);
	await f.install();
	expect(f.current()).toBe("2");
});

it.skipIf(process.platform === "win32")(
	"rechecks a linked package even if its target matches a local path",
	async () => {
		const f = await library("local/version.ts");
		const dir = dirname(f.file);
		for (const folder of ["local", "next", "node_modules"]) await mkdir(join(dir, folder));
		await writeFile(join(dir, "local/version.ts"), 'export const revision = "1"');
		await writeFile(join(dir, "next/version.ts"), 'export const revision = "2"');
		const link = join(dir, "node_modules/local");
		await symlink("../local", link);
		const first = await f.list();
		await rm(link);
		await symlink("../next", link);
		expect((await f.change("install", first.sourceRevision)).status).toBe(409);
		await f.install();
		expect(f.current()).toBe("2");
	},
);

it("refreshes an optional import when its missing file appears before approval", async () => {
	const f = await library();
	await writeFile(
		f.file,
		`let version = "1";
		try { version = require("./optional.js").version } catch {}
		export default {name:"count",ui:{id:"count",name:"Count",views:["panel"],html:version}}`,
	);
	const first = await f.list();
	expect(first.available).toBe(true);
	await writeFile(join(dirname(f.file), "optional.js"), 'exports.version = "2"');
	expect((await f.change("install", first.sourceRevision)).status).toBe(409);
	await f.install();
	expect(f.current()).toBe("2");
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
	expect((await f.change("update", sourceRevision)).status).toBe(400);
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

it("can roll a versioned offer back to its original unversioned module", async () => {
	const f = await library();
	await writeFile(f.file, 'export default {name:"count",ui:{id:"count",name:"Count",views:["panel"],html:"Plain"}}');
	await f.install();
	expect(f.current()).toBe("Plain");
	await writeFile(
		f.file,
		'export default {name:"count",bundle:{apiVersion:1,version:"1"},ui:{id:"count",name:"Count",views:["panel"],html:"Bundled"}}',
	);
	await f.install("update");
	expect(f.current()).toBe("Bundled");
	const { previous } = await f.list();
	expect((await f.change("rollback", previous.hash)).ok).toBe(true);
	await f.restart();
	expect(f.current()).toBe("Plain");
	expect(await f.list()).not.toHaveProperty("version");
});

it("reports unavailable revision history without masking a stale update or replacing the installed tools", async () => {
	const f = await library();
	await f.install();
	await f.write(2);
	const stale = await f.list();
	await f.write(3);
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const save = vi.spyOn(ModuleStore.prototype, "publish").mockImplementationOnce(() => {
		throw new Error("disk full");
	});
	try {
		expect((await f.change("update", stale.sourceRevision)).status).toBe(409);
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Could not record extension failure: .*disk full/));
		expect(f.current()).toBe("1");
		expect(await f.history()).toHaveLength(1);
	} finally {
		warn.mockRestore();
		save.mockRestore();
	}
	await f.restart();
	expect(f.current()).toBe("1");
});

describe("Chat-created modules", () => {
	const { start } = useChatHost();

	it("rejects a queued edit after disabling and enabling the same revision", async () => {
		const host = await start();
		const { call, live, faux } = host;
		const chat = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const access = `/api/channels/${chat.id}/device-work`;
		const latest = async () => (await (await call(access)).json()).changes[0];
		const post = (body: object) => ({ method: "POST", body: JSON.stringify(body) });
		expect((await call(access, post({ action: "grant" }))).ok).toBe(true);
		const installed = await toolTurn(host, chat.id, "manage_plugin", {
			action: "create",
			plugin: "clock",
			source: 'export default {name:"clock"}',
		});
		expect(installed.isError, installed.text).toBe(false);
		await expect.poll(latest).toMatchObject({ action: "install", state: "applied" });
		const modules = "/api/host-modules";
		const [{ id, revision, lastChange }] = await (await call(modules)).json();
		const update = {
			action: "update",
			plugin: id,
			whenIdle: true,
			source: 'export default {name:"clock", documentation:"Updated"}',
		};
		const finish = Promise.withResolvers<void>();
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("manage_plugin", update)], { stopReason: "toolUse" }),
			async () => {
				await finish.promise;
				return fauxAssistantMessage("Queued.");
			},
		]);
		try {
			await live.runtime.sendMessage(chat.id, { content: "Update the clock." });
			await expect.poll(latest).toMatchObject({ action: "update", state: "queued" });
			for (const action of ["disable", "enable"]) expect((await call(modules, post({ id, action }))).ok).toBe(true);
		} finally {
			finish.resolve();
		}
		await expect.poll(latest).toMatchObject({ action: "update", state: "failed", reason: "changed" });
		expect(await (await call(modules)).json()).toMatchObject([
			{ id, enabled: true, revision, sourceRevision: revision, lastChange: lastChange + 2 },
		]);
	});
});

it("publishes an approved TypeScript catalog to an authenticated client outside a checkout", async () => {
	const { connectHostObjects } = await import("../../support/host-objects.js");
	const { Type } = await import("typebox");
	const { defineObject, openObject } = await import("@tome/kit/objects");
	const reports = defineObject({
		name: "reports.available",
		version: 1,
		key: Type.Null(),
		view: Type.Array(Type.String()),
		methods: {},
	});
	const f = await library();
	async function write(title: string) {
		await writeFile(
			f.file,
			[
				'import {Type,defineCatalog,defineObject,provideObject,definePlugin,type HostSession} from "@tome/server/v1";',
				'const reports=defineObject({name:"reports.available",version:1,key:Type.Null(),view:Type.Array(Type.String()),methods:{}});',
				'const titles=defineCatalog("reports.titles",Type.String());',
				`export default definePlugin({name:"finance",version:${JSON.stringify(title)},start(ctx){`,
				'if(!ctx.objects) throw Error("Start the host first."); const list=ctx.objects.catalog(titles);',
				"const shared=provideObject<typeof reports,HostSession>(reports,{allow:({principal})=>!principal.device,open:({invalidate})=>({",
				"read:()=>list.getSnapshot().map(x=>x.value),methods:{},close:list.subscribe(invalidate)})});",
				`return {objects:[shared],contributions:[titles.item("monthly",${JSON.stringify(title)})]};`,
				"}});",
			].join("\n"),
		);
		expect((await f.list()).buildError).toBeUndefined();
	}
	await write("April");
	await f.install();
	const link = await connectHostObjects(f.host);
	try {
		const list = await openObject(link, reports, null);
		expect(list.getSnapshot()).toEqual({ status: "ready", value: ["April"] });
		await write("May");
		await f.install("update");
		await expect.poll(() => list.getSnapshot()).toEqual({ status: "ready", value: ["May"] });
		await f.change("disable");
		await expect.poll(() => list.getSnapshot().status).toBe("unavailable");
	} finally {
		link.close();
	}
});

it("holds a conversation worker only while a permitted prompt cache is warm", async () => {
	let worker: SessionProcess | undefined;
	const f = await library(undefined, (id, host) => {
		worker = launchLocalSession(id, host);
		return worker;
	});
	// Large simulated cache-write price makes a short test prompt eligible without a paid provider.
	await writeFile(
		f.file,
		`import {definePlugin} from "@tome/server/v1";
	import {fauxProvider,fauxAssistantMessage} from "@tome/ai";
	const model=fauxProvider({provider:"plugin.recall",api:"anthropic-messages",models:[{
		id:"custom",cost:{input:1000,output:1,cacheRead:0.1,cacheWrite:1500}
	}]});
	model.getModel().promptCache={short:300};
	model.setResponses([fauxAssistantMessage('Ready')]);
	const provider={...model.provider,streamSimple(m,c,o){
		void o?.onPayload?.({},m);
		return model.provider.streamSimple(m,c,o);
	}};
	export default definePlugin({name:"recall",version:"1",agent:{providers:[provider]}});
	`,
	);
	await f.install();
	const { auth, db, runtime } = f.host;
	const provider = "plugin.recall";
	await auth.setPromptCache(provider, { retention: "short", warm: true });
	await db.updateSettings({ defaultProvider: provider, defaultModel: "custom", onboardingCompleted: true });
	const { id } = await runtime.createChannel({ agentId: "agent-tome" });
	await runtime.sendMessage(id, { content: "Review this. ".repeat(500) });
	await expect
		.poll(async () => (await runtime.getChannelDetail(id))?.messages.at(-1)?.content, {
			timeout: 20000,
			interval: 100,
		})
		.toBe("Ready");
	await expect.poll(() => worker?.idleUntil).toBeGreaterThan(Date.now());
	await auth.setPromptCache(provider, { retention: "none", warm: false });
	await expect.poll(() => worker?.idleUntil).toBe(0);
}, 30000);

it("offers plugin providers in Connect AI and switches a real chat worker with the reviewed revision", async () => {
	const f = await library(undefined, true);
	const id = "plugin.orbit";
	async function offer(version: string, source = "provider") {
		await writeFile(
			f.file,
			[
				'import { definePlugin } from "@tome/server/v1"',
				'import { envApiKeyAuth, fauxProvider, fauxAssistantMessage } from "@tome/ai"',
				'const model = fauxProvider({provider: "plugin.orbit", api: "orbit-chat", models:[{ id: "demo", name: "Orbit mini" }]})',
				`model.setResponses(Array.from({length:4}, () => fauxAssistantMessage("Revision ${version}")))`,
				'const provider = {...model.provider, name: "Orbit", auth: {apiKey: envApiKeyAuth("Orbit key", [])}}',
				`export default definePlugin({name:"orbit",version:"${version}",agent:{providers:[${source}]}})`,
			].join("\n"),
		);
	}
	const menu = async () => {
		const data = await (
			await fetch(`${f.host.url}/api/bootstrap`, { headers: { "x-tome-token": f.host.token } })
		).json();
		return data.providerCatalog.find((entry: { id: string }) => entry.id === id);
	};
	const processDependent = `process.pid === ${process.pid} ? provider : { ...provider, getModels:()=>[], getAllModels:()=>[] }`;
	await offer("0", processDependent);
	const firstAttempt = await f.change("install", (await f.list()).sourceRevision);
	expect(firstAttempt.status).toBe(400);
	expect(await firstAttempt.text()).toContain("disagree");
	expect(await menu()).toBeUndefined();
	await offer("1");
	expect(await menu()).toBeUndefined();
	await f.install();
	expect(await menu()).toMatchObject({ name: "Orbit", supportsApiKey: true, supportsOAuth: false });
	expect(await f.host.auth.resolveModelRef({ provider: id })).toBeNull();
	const login = f.host.auth.startApiKeyLogin(id);
	await expect.poll(() => f.host.auth.getOAuthSession(login.id)?.promptType).toBe("secret");
	const prompt = f.host.auth.getOAuthSession(login.id)?.promptId;
	if (!prompt) throw new Error("Missing key prompt.");
	f.host.auth.submitOAuthCode(login.id, "private-test-key", prompt);
	await expect.poll(() => f.host.auth.getOAuthSession(login.id)?.status).toBe("completed");
	const { id: channel } = await f.host.runtime.createChannel({ agentId: "agent-tome" });
	async function run(version: string) {
		await f.host.runtime.sendMessage(channel, { content: "Which revision?" });
		await expect
			.poll(
				async () => ({
					running: await f.host.runtime.isChannelRunning(channel),
					answer: (await f.host.runtime.getChannelDetail(channel))?.messages.at(-1)?.content,
				}),
				{ timeout: 20000, interval: 100 },
			)
			.toEqual({ running: false, answer: `Revision ${version}` });
	}
	await run("1");
	expect(() => f.host.runtime.reloadExtensions([])).toThrow(/session workers/i);
	await expect(f.host.runtime.refreshSavedTools([])).rejects.toThrow(/session workers/i);
	await offer("2");
	await f.install("update");
	await f.host.auth.init();
	await run("2");
	await offer("3", ' {...provider,id:"openai"}');
	expect((await f.change("update", (await f.list()).sourceRevision)).status).toBe(400);
	await offer("4", processDependent);
	const mismatch = await f.change("update", (await f.list()).sourceRevision);
	expect(mismatch.status).toBe(400);
	expect(await mismatch.text()).toContain("disagree");
	await run("2");
	expect((await f.change("rollback", (await f.list()).previous.hash)).status).toBe(200);
	await run("1");
	expect((await f.change("disable")).ok).toBe(true);
	expect(await menu()).toBeUndefined();
	expect(f.host.auth.models.getProvider(id)).toBeUndefined();
	const offline = await f.host.auth.getCatalogue();
	expect(offline.connections.find((provider) => provider.id === id)).toMatchObject({
		login: "api-key",
		ready: false,
		isDefault: true,
		models: [],
	});
	expect(offline.defaultProvider).toBe(id);
	expect(await f.host.auth.resolveModelRef({ provider: id })).toBeNull();
	expect((await f.change("enable")).ok).toBe(true);
	await run("1");
	await f.restart();
	await run("1");
	expect((await f.change("remove")).ok).toBe(true);
	expect(f.host.auth.models.getProvider(id)).toBeUndefined();
}, 120_000);

it("shows a rejected save after restart and keeps the running and selected versions unchanged", async () => {
	const f = await library();
	await f.install();
	const original = (await f.list()).revision;
	await f.write(2);
	const pending = (await f.list()).sourceRevision;
	using save = vi.spyOn(ModuleStore.prototype, "publish").mockImplementationOnce(() => {
		throw new Error("disk full");
	});
	expect((await f.change("update", pending)).status).toBe(400);
	expect(save).toHaveBeenCalledTimes(2);
	for (const restart of [false, true]) {
		if (restart) await f.restart();
		expect(await f.status()).toMatchObject({
			selected: original,
			active: original,
			decision: { state: "rejected", failure: "save", revision: pending },
		});
		expect(f.current()).toBe("1");
	}
});
