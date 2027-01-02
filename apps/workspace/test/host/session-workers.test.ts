import * as nativeKeys from "../../src/storage/system-keychain.js";
import { setKeyStorage } from "../../src/storage/workspace-key.js";
import { chatAppCaller } from "../support/connected-app.js";
import { SqliteCredentialStore } from "../../src/storage/credential-store.js";
import { SecretBox } from "../../src/security.js";
import { expectPresent } from "../../../../test/expect-present.ts";
import { launchLocalSession } from "../../src/workers/session-workers.js";
import { saveAttachment } from "../../plugins/attachments/server/save-attachment.js";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, realpath, readFile, rm, writeFile, symlink, mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect, vi, onTestFinished } from "vitest";
import { Type } from "typebox";
import { WebSocket } from "ws";
import {
	HostModuleStatusSchema,
	endpointDefaults,
	PendingWorkSchema,
	readSchema,
	type ServerEvent,
} from "@tome/shared";
import { chatFolder, requireIsolation } from "../../src/workers/workspace-isolation.js";
import { createTomeServer } from "../../src/http/http-server.js";
import { openEventsWs } from "./fixtures/test-server.js";

// Budget for both cold starts when a test needs two workers on the same host.
function workerPoll(starts: 1 | 2 = 1) {
	return { timeout: starts * 20_000, interval: 100 };
}

async function fixture(isolateWorkspaces = false, standardLauncher = false, pairedOffers = false) {
	const dir = await mkdtemp(join(tmpdir(), "tome-workers-"));
	const bundle = join(dir, "extensions", "reports");
	await mkdir(bundle, { recursive: true });
	const path = join(bundle, "worker.mjs");
	const offered = join(dir, "offered.mjs");
	const companion = join(dir, "companion.mjs");
	const helper = join(bundle, "helper.mjs");
	await writeFile(helper, 'export const report="only this chat", action="record_once"');
	const log = join(dir, "calls");
	await writeFile(log, "");
	await writeFile(
		path,
		`import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
 import { report,action } from './helper.mjs';
 export default {name:"fixture",
 approvalPolicy({tool,args}) {
 if(tool === "report_worker" && args.label === "policy")return {kind:"ask",reason:"Confirm worker report"};
 },
 tools:["safe","unsafe"].map(replay=>({name:replay==="safe"?"report_worker":action,description:"Report worker",parameters:{type:"object",properties:{label:{type:"string"}}},replay,
 async execute({label}) {
 if(label==="inspect")return {output:[{type:"text",text:existsSync("note.txt")&&!existsSync(${JSON.stringify(log)})?report:"wrong files"}]};
 appendFileSync(${JSON.stringify(log)},label+" "+process.pid+"\\n");
 const marker = ${JSON.stringify(join(dir, "crashed"))};
 if((label==="crash" || label==="unsafe") && process.pid!==${process.pid} && !existsSync(marker)){
 writeFileSync(marker,"once"); process.kill(process.pid,"SIGKILL");
 }
 return {output:[{type:"text",text:"worker "+process.pid}]};
 }}))}`,
	);
	const paths: string[] = [];
	const outputLimits: number[] = [];
	const usesEndpointKey: boolean[] = [];
	const outputs = new Map<string, string>();
	const prompts = new Map<string, string>();
	const assignments: string[] = [];
	const tools = new Map<string, [string, Record<string, unknown>]>([
		["unsafe", ["record_once", { label: "unsafe" }]],
		["browser", ["computer_read", {}]],
		["cancel", ["computer_read", {}]],
		["parent", ["spawn_subagent", { role: "Reader", task: "leaf task", readOnly: true, wait: true }]],
	]);
	const model = createServer(async (req, res) => {
		paths.push(req.url ?? "");
		usesEndpointKey.push(req.headers.authorization === "Bearer fixture");
		let body = "";
		for await (const chunk of req) body += chunk;
		const { messages, max_tokens, max_completion_tokens } = JSON.parse(body);
		outputLimits.push(max_tokens ?? max_completion_tokens);
		const last = messages.at(-1);
		const attachment = last.role === "user" && messages.at(-2)?.role === "tool" && Array.isArray(last.content);
		const history = attachment ? messages.slice(0, -1) : messages;
		const input = history.findLast((m: { role: string }) => m.role === "user").content;
		const label = typeof input === "string" ? input : input[0].text;
		prompts.set(label, JSON.stringify(messages.filter((m: { role: string }) => m.role === "system")));
		const done = history.at(-1).role === "tool" || label.includes("leaf task");
		if (label.includes("leaf task")) assignments.push(JSON.stringify(history));
		if (done) outputs.set(label, JSON.stringify(history.at(-1).content));
		const [name, args] = tools.get(label) ?? ["report_worker", { label }];
		const delta = done
			? { content: "Completed" }
			: {
					tool_calls: [
						{
							index: 0,
							id: "call1",
							type: "function",
							function: { name, arguments: JSON.stringify(args) },
						},
					],
				};
		res.writeHead(200, { "Content-Type": "text/event-stream" });
		for (const [d, finishReason] of [
			[{ role: "assistant", ...delta }, null],
			[{}, done ? "stop" : "tool_calls"],
		]) {
			res.write(
				"data: " +
					JSON.stringify({
						id: "msg",
						object: "chat.completion.chunk",
						created: 1,
						model: "demo",
						choices: [{ index: 0, delta: d, finish_reason: finishReason }],
					}) +
					"\n\n",
			);
		}
		res.end("data: [DONE]\n\n");
	});
	model.listen(0, "127.0.0.1");
	await once(model, "listening");
	const addr = model.address();
	if (!addr || typeof addr === "string") throw new Error("Expected TCP port");
	const launches: number[] = [];
	const exits: number[] = [];
	const start = (restart = false) =>
		createTomeServer({
			dataDir: dir,
			port: 0,
			webDistDir: null,
			sessionWorkers: standardLauncher,
			appExtensions:
				isolateWorkspaces || standardLauncher
					? []
					: [
							{
								name: "metered-runner",
								apiVersion: 1,
								version: "1",
								reload: "live",
								start: () => ({}),
								launchSession(id, host) {
									launches.push(id);
									const worker = launchLocalSession(id, host);
									void worker.done.then(() => exits.push(id));
									return worker;
								},
							},
						],
			isolateWorkspaces: isolateWorkspaces && !restart,
			extensionFiles: [path],
			offeredExtensions: isolateWorkspaces ? [] : pairedOffers ? [offered, companion] : [offered],
			watchExtensions: isolateWorkspaces,
		});
	let host = await start();
	onTestFinished(async () => {
		await host.close();
		model.close();
		await rm(dir, { recursive: true, force: true });
	}, 30_000);
	await host.auth.saveCustomEndpoint({
		id: "fixture",
		name: "Fixture",
		baseUrl: `http://127.0.0.1:${addr.port}/v1`,
		models: ["demo"],
		defaultModel: "demo",
		apiKey: "fixture",
	});
	await host.db.updateSettings({ defaultProvider: "fixture", defaultModel: "demo" });
	const agentId = "agent-tome";
	await host.db.updateAgent(agentId, { enabledTools: ["report_worker"] });
	const send = async (content: string) => {
		const chat = await host.runtime.createChannel({
			agentId,
			approvalMode: content === "approval" ? "ask_always" : "auto_approve",
		});
		await host.runtime.sendMessage(chat.id, { content });
		return chat.id;
	};
	const calls = async () => (await readFile(log, "utf8")).trim().split("\n").filter(Boolean);
	const complete = async (id: string, workerStarts: 1 | 2 = 1) => {
		await expect
			.poll(
				async () => ({
					content: (await host.runtime.getChannelDetail(id))?.messages.at(-1)?.content,
					running: await host.runtime.isChannelRunning(id),
				}),
				workerPoll(workerStarts),
			)
			.toEqual({ content: "Completed", running: false });
	};
	return {
		offered,
		companion,
		launches,
		exits,
		get host() {
			return host;
		},
		agentId,
		helper,
		tools,
		outputs,
		prompts,
		assignments,
		paths,
		outputLimits,
		usesEndpointKey,
		baseUrl: `http://127.0.0.1:${addr.port}`,
		send,
		complete,
		calls,
		restart: async () => {
			await host.close();
			host = await start(true);
		},
	};
}

it("switches an idle launcher without disturbing a running worker", async () => {
	const { host, send, complete, launches } = await fixture();
	const started: number[] = [];
	const next = {
		name: "metered-runner",
		version: "2",
		apiVersion: 1,
		reload: "live",
		start: () => ({}),
		launchSession: (id: number, context: Parameters<typeof launchLocalSession>[1]) => {
			started.push(id);
			return launchLocalSession(id, context);
		},
	} as const;
	const { launchSession, ...withoutLauncher } = next;
	await expect(host.reloadApp(withoutLauncher)).rejects.toThrow(/worker transport/);
	await expect(host.reloadApp({ ...next, agent: { name: next.name } })).rejects.toThrow(/offered file/);
	await host.reloadApp(next);
	const id = await send("use replacement");
	await expect.poll(() => started.length, workerPoll()).toBe(1);
	await expect(host.reloadApp({ ...next, version: "3" })).rejects.toThrow(/active sessions/);
	await complete(id);
	expect(launches).toEqual([]);
}, 45_000);

it("forks only history before the delegating turn across independent session workers", async () => {
	const app = await fixture(false, true);
	await app.host.db.updateAgent(app.agentId, { enabledTools: ["spawn_subagent", "report_worker"] });
	const earlier = "Prior project detail 6221";
	const current = "New request for parent only 9427";
	const parent = await app.send(earlier);
	await app.complete(parent);
	app.tools.set(current, [
		"spawn_subagent",
		{ role: "Reader", task: "leaf task 8532", context: "fork", tools: [], readOnly: true, wait: true },
	]);
	await app.host.runtime.sendMessage(parent, { content: current });
	await app.complete(parent, 2);
	expect(app.assignments).toHaveLength(1);
	expect(app.assignments[0]).toContain("leaf task 8532");
	expect(app.assignments[0]).toContain(earlier);
	expect(app.assignments[0]).not.toContain(current);
}, 65_000);

it("checks device work on the host while a worker requests a tool change", async () => {
	const app = await fixture(false, true);
	const { host, agentId } = app;
	const chat = await host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const url = `${host.url}/api/channels/${chat.id}/device-work`;
	const headers = { "x-tome-token": host.token };
	const grant = () => fetch(url, { headers, method: "POST", body: JSON.stringify({ action: "grant" }) });
	expect((await grant()).status).toBe(403);
	await host.db.updateAgent(agentId, { enabledTools: ["report_worker", "bash"] });
	expect((await grant()).status).toBe(200);
	app.tools.set("host report", ["inspect_tome", {}]);
	await host.runtime.sendMessage(chat.id, { content: "host report" });
	await app.complete(chat.id);
	expect(app.outputs.get("host report")).toContain("appRoot");
	expect(app.outputs.get("host report")).not.toContain(host.token);
	app.tools.set("make clock", [
		"manage_plugin",
		{
			action: "create",
			plugin: "session-clock",
			source: `export default {name:"session-clock", tools:[{
				name:"clock_tick",description:"Read the clock",parameters:{type:"object",properties:{}},replay:"safe",
				async execute() { return {output:[{type:"text",text:"Clock reports 10:14"}]}; }
			}]}`,
		},
	]);
	await host.runtime.sendMessage(chat.id, { content: "make clock" });
	await app.complete(chat.id);
	expect(app.outputs.get("make clock")).toContain("applied");
	expect(host.runtime.extensionNames).toContain("session-clock");
	const records = readSchema(
		Type.Array(HostModuleStatusSchema),
		await (await fetch(`${host.url}/api/host-modules/status`, { headers })).json(),
	);
	const clock = expectPresent(records.find((record) => record.selected !== null));
	expect(clock.selected).toBe(clock.active);
	expect(clock.workers).toContainEqual(expect.objectContaining({ state: "running", active: clock.selected }));
	app.tools.set("before permission", ["clock_tick", {}]);
	await host.runtime.sendMessage(chat.id, { content: "before permission" });
	await app.complete(chat.id);
	expect(app.outputs.get("before permission")).not.toContain("Clock reports 10:14");
	await host.db.updateAgent(agentId, { enabledTools: ["report_worker", "bash", "clock_tick"] });
	app.tools.set("after permission", ["clock_tick", {}]);
	await host.runtime.sendMessage(chat.id, { content: "after permission" });
	await app.complete(chat.id);
	expect(app.outputs.get("after permission")).toContain("Clock reports 10:14");
	app.tools.set("turn off preview", ["manage_plugin", { action: "disable", plugin: "preview" }]);
	await host.runtime.sendMessage(chat.id, { content: "turn off preview" });
	await app.complete(chat.id);
	expect(app.outputs.get("turn off preview")).toContain("queued");
	await expect
		.poll(async () => (await (await fetch(url, { headers })).json()).changes[0]?.state, workerPoll())
		.toBe("applied");
}, 45000);

it("keeps one model call when a live worker stalls after receiving the reply", async () => {
	const app = await fixture();
	// Pause only the worker's first local model response, longer than the old five-second lease.
	const paused = join(app.host.db.dataDir, "paused");
	await writeFile(
		app.helper,
		`
import { writeFileSync } from "node:fs";
const send = globalThis.fetch;
globalThis.fetch = async (...args) => {
 const response = await send(...args);
 if(response.url.endsWith("/v1/chat/completions")){
  globalThis.fetch = send;
  writeFileSync(${JSON.stringify(paused)}, "model reply received");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5500);
 }
 return response;
};
export const report="only this chat", action="record_once";`,
	);
	const chat = await app.send("leaf task");
	await expect.poll(() => app.paths.length, workerPoll()).toBe(1);
	await app.complete(chat);
	expect(existsSync(paused)).toBe(true);
	expect(app.launches).toHaveLength(1);
	expect(app.paths).toEqual(["/v1/chat/completions"]);
}, 45_000);

it("uses the host's unlocked key for new workers without regenerating a missing reference", async () => {
	const app = await fixture(false, true);
	const file = join(app.host.db.dataDir, "master.key");
	await rm(file);
	const chat = await app.send("leaf task");
	await expect.poll(() => existsSync(file) || app.usesEndpointKey.length > 0, workerPoll()).toBe(true);
	expect(existsSync(file)).toBe(false);
	await app.complete(chat);
	expect(app.usesEndpointKey).toEqual([true]);
}, 30000);

it.runIf(process.platform === "linux")("rejects redirected private folders and shared system mounts", async () => {
	const dir = await realpath(await mkdtemp(join(tmpdir(), "private-folder-")));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const first = chatFolder(dir, 1);
	await symlink(first, join(dir, ".sessions", "2"), "dir");
	expect(() => chatFolder(dir, 2)).toThrow(/real directory/);
	expect(() => chatFolder(dir, 0)).toThrow(/conversation ID/);
	expect(() => requireIsolation("/usr/local/tome")).toThrow(/outside|Bubblewrap/);
	await symlink(first, join(dir, "workspaces"), "dir");
	await expect(createTomeServer({ dataDir: dir, port: 0, isolateWorkspaces: true })).rejects.toThrow(
		/real directory|Bubblewrap/,
	);
	expect(existsSync(join(dir, "tome.sqlite"))).toBe(false);
});

it.runIf(process.platform === "linux" && existsSync("/usr/bin/bwrap"))(
	"unlocks isolated chat workers without exposing the host keychain bus or a mounted key file",
	async () => {
		const app = await fixture(true);
		let stored: string | null = null;
		const reads = vi.fn(() => stored);
		const mock = vi.spyOn(nativeKeys, "systemKeychain").mockImplementation(() => ({
			read: reads,
			get: async () => stored,
			async put(value) {
				stored = value;
			},
			async remove() {
				stored = null;
				return true;
			},
		}));
		try {
			await setKeyStorage(app.host.db.dataDir, "keychain");
			await app.host.db.updateAgent(app.agentId, { enabledTools: ["bash"] });
			app.tools.set("keys", [
				"bash",
				{
					command:
						'test -z "$DBUS_SESSION_BUS_ADDRESS" && test ! -e "' +
						join(app.host.db.dataDir, "master.key") +
						'" && echo isolated',
				},
			]);
			const chat = await app.send("keys");
			await app.complete(chat);
			expect(app.outputs.get("keys")).toContain("isolated");
			expect(reads).not.toHaveBeenCalled();
		} finally {
			mock.mockRestore();
		}
	},
	30000,
);

it.runIf(process.platform === "linux" && existsSync("/usr/bin/bwrap"))(
	"keeps files private across chats, including shell commands, and reopens the same files",
	async () => {
		const app = await fixture(true);
		const { agentId, tools, outputs, send, complete } = app;
		await app.host.db.updateAgent(agentId, {
			enabledTools: ["bash", "read", "write", "send_file", "report_worker", "spawn_subagent", "lookup_docs"],
		});
		const original = expectPresent(await app.host.db.getAgent(agentId)).workspaceDir;
		const make = async (label: string) => {
			tools.set(label, ["bash", { command: `printf '${label}' > note.txt && cat note.txt` }]);
			const id = await send(label);
			await complete(id);
			expect(outputs.get(label)).toContain(label);
			return id;
		};
		const one = await make("alpha");
		const first = expectPresent(await app.host.runtime.getChannelDetail(one)).agent.workspaceDir;
		expect(first).not.toBe(original);
		const two = await make("beta");
		const second = expectPresent(await app.host.runtime.getChannelDetail(two)).agent.workspaceDir;
		expect(first).not.toBe(second);
		expect(await readFile(join(first, "note.txt"), "utf8")).toBe("alpha");
		expect(await readFile(join(second, "note.txt"), "utf8")).toBe("beta");
		const ask = async (label: string, tool: string, args: Record<string, unknown>) => {
			tools.set(label, [tool, args]);
			await app.host.runtime.sendMessage(two, { content: label });
			await complete(two);
			return outputs.get(label);
		};
		const hidden = [
			join(first, "note.txt"),
			app.host.db.dbPath,
			join(app.host.db.dataDir, "master.key"),
			join(original, "host.txt"),
		];
		await writeFile(expectPresent(hidden[3]), "owner only");
		expect(
			await ask("visibility", "bash", {
				command: `for f in ${hidden.map((p) => JSON.stringify(p)).join(" ")}; do if test -e "$f"; then echo visible; exit 1; fi; done; cat note.txt`,
			}),
		).toContain("beta");
		expect(await ask("read", "read", { path: "note.txt" })).toContain("beta");
		expect.soft(await ask("guides", "lookup_docs", { action: "list" })).toContain("app/");
		expect.soft(await ask("api", "lookup_docs", { action: "list", scope: "api" })).toContain("api/agent");
		expect(await ask("inspect", "report_worker", { label: "inspect" })).toContain("only this chat");
		const replacement = join(app.host.db.dataDir, "update.mjs");
		await writeFile(replacement, 'export const report="new helper", action="record_reloaded"');
		await rename(replacement, app.helper);
		await expect.poll(() => app.host.runtime.extensionTools, { timeout: 5000 }).toContain("record_reloaded");
		await expect
			.poll(() => ask("refresh", "report_worker", { label: "inspect" }), { timeout: 5000 })
			.toContain("new helper");
		const shared = await ask("share", "send_file", { path: "note.txt" });
		expect(shared).toContain("Shared file");
		expect(shared).not.toContain("/api/attachments/");
		const [file] = await app.host.db.listChatFiles("note.txt");
		expect(file?.channelId).toBe(two);
		const download = await fetch(app.host.url + expectPresent(file).url, {
			headers: { "x-tome-token": app.host.token },
		});
		expect(await download.text()).toBe("beta");
		const branch = await app.host.runtime.forkChannel(two);
		const copy = expectPresent(await app.host.runtime.getChannelDetail(branch.id));
		expect(copy.agent.workspaceDir).not.toBe(second);
		expect(existsSync(join(copy.agent.workspaceDir, "note.txt"))).toBe(false);
		const api = (sub: string) =>
			fetch(`${app.host.url}/api/computers/${agentId}/${sub}`, {
				headers: { "x-tome-token": app.host.token },
			});
		expect((await api("files")).status).toBe(404);
		expect((await api("files?channelId=unknown")).status).toBe(404);
		const other = await app.host.db.createProject({ name: "Separate agent" });
		const otherChat = await app.host.runtime.createChannel({ agentId: other.id });
		expect((await api(`files?channelId=${otherChat.id}`)).status).toBe(404);
		for (const [id, expected] of [
			[two, "beta"],
			[one, "alpha"],
		] as const) {
			const preview = await api(`file?path=note.txt&channelId=${id}`);
			expect(await preview.json()).toMatchObject({ content: expected });
			const socket = new WebSocket(
				`${app.host.url.replace("http://", "ws://")}/ws/computers/${agentId}/terminal?channelId=${id}`,
				[`tome-token.${app.host.token}`],
			);
			let transcript = "";
			socket.on("message", (raw, binary) => {
				if (binary) transcript += raw.toString();
				else {
					const message = JSON.parse(raw.toString());
					if (message.type === "snapshot") transcript += message.data;
					if (message.type === "ready")
						socket.send(
							JSON.stringify({
								type: "input",
								data: `test ! -e "${app.host.db.dbPath}" && printf 'Result=' && cat note.txt; echo\r`,
							}),
						);
				}
			});
			try {
				await expect.poll(() => transcript, { timeout: 5000 }).toContain(`Result=${expected}`);
				if (id === one) {
					expect(transcript).not.toContain("Result=beta");
					const terminated = once(socket, "close");
					const deleted = await fetch(`${app.host.url}/api/channels/${id}`, {
						method: "DELETE",
						headers: { "x-tome-token": app.host.token },
					});
					expect(deleted.status).toBe(200);
					await terminated;
					expect((await api(`files?channelId=${id}`)).status).toBe(404);
				}
			} finally {
				socket.close();
			}
		}
		await app.restart();
		expect(app.host.db.isolateWorkspaces).toBe(true);
		expect(await ask("again", "bash", { command: "cat note.txt" })).toContain("beta");
		const parent = await send("parent");
		await complete(parent, 2);
		await expect
			.poll(async () => (await app.host.runtime.getChannelDetail(parent))?.subagents[0]?.status, { timeout: 5000 })
			.toBe("completed");
		const parentDetail = expectPresent(await app.host.runtime.getChannelDetail(parent));
		const childDetail = expectPresent(
			await app.host.runtime.getChannelDetail(expectPresent(parentDetail.subagents[0]).childChannelId),
		);
		expect(childDetail.agent.workspaceDir).not.toBe(parentDetail.agent.workspaceDir);
	},
	60000,
);

it("keeps an approved SSH listener on the host until the worker's chat is deleted", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	const { host, agentId, tools, launches, outputs, complete } = await fixture();
	const enabledTools = ["remote_command", "remote_port"];
	await host.db.updateAgent(agentId, { enabledTools });
	const project = await host.db.createProject({ name: "Kitchen", projectMachine: "studio", enabledTools });
	const { id } = await host.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const ports = async () => {
		const res = await fetch(new URL("/api/machines", host.url), { headers: { "x-tome-token": host.token } });
		return (await res.json()).forwards;
	};
	const label = "forward development server";
	tools.set(label, ["remote_port", { action: "open", port: 5173, name: "Site" }]);
	await host.runtime.sendMessage(id, { content: label });
	const decision = await vi.waitFor(async () => {
		const record = (await host.db.approvals.list({ channelId: id, status: "pending" }))[0];
		expect(record?.toolName).toBe("remote_port");
		return expectPresent(record);
	}, workerPoll());
	expect(await ports()).toEqual([]);
	await host.runtime.decideApproval(decision.id, "allow_once");
	await complete(id);
	expect(launches.length).toBeGreaterThan(0);
	expect(outputs.get(label)).toContain("5173");
	expect(await ports()).toMatchObject([{ machine: "studio", remote: 5173, name: "Site" }]);
	expect(await host.runtime.deleteChannel(id)).toBe(true);
	expect(await ports()).toEqual([]);
}, 60_000);

it("routes a worker's typed widget request to its own chat and returns the reviewed result", async () => {
	const { host, agentId, tools, complete, outputs, launches } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["widget_action"] });
	const { id } = await host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const file = await saveAttachment(
		host.db,
		{ channelId: id, origin: "artifact", filename: "chart.html", mimeType: "text/html" },
		Buffer.from('<!-- tome {"id":"chart","name":"Chart","views":["widget"]} --><h1>Chart</h1>'),
	);
	const session = crypto.randomUUID();
	const post = async (body: object) => {
		const response = await fetch(`${host.url}/api/attachments/${file.id}/widget/actions`, {
			method: "POST",
			body: JSON.stringify({ session, ...body }),
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
		});
		expect(response.status).toBe(200);
		return response.json();
	};
	await post({ action: "enable", actions: [{ name: "average", input: "null", output: "number" }] });
	tools.set("widget list", ["widget_action", {}]);
	await host.runtime.sendMessage(id, { content: "widget list" });
	// An open tab polls while the worker starts. Otherwise a slow model can outlive the widget session.
	await vi.waitUntil(async () => {
		await post({ action: "poll" });
		return outputs.has("widget list");
	}, workerPoll());
	await complete(id);
	expect(launches.length).toBeGreaterThan(0);
	const widget = expectPresent(outputs.get("widget list")?.match(/[a-f0-9-]{36}/)?.[0]);
	tools.set("widget average", ["widget_action", { request: { widget, name: "average", value: null } }]);
	await host.runtime.sendMessage(id, { content: "widget average" });
	const request = await vi.waitFor(async () => {
		const { request } = await post({ action: "poll" });
		expect(request).toMatchObject({ name: "average", running: false, value: null });
		return request;
	}, workerPoll());
	await post({ action: "run", id: request.id });
	await post({ action: "result", id: request.id, value: 4593 });
	await complete(id);
	expect(outputs.get("widget average")).toContain("4593");
});

it("saves successive versions of the same file in a worker with Preview enabled", async () => {
	const { host, agentId, tools, send, complete, outputs } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["write", "codemode"] });
	const agent = expectPresent(await host.db.getAgent(agentId));
	tools.set("revise", [
		"codemode",
		{
			code: 'for (const content of ["draft", "final"]) await tools.write({path: "page.txt", content}); return "Saved both revisions";',
		},
	]);
	await complete(await send("revise"));
	expect(outputs.get("revise")).toContain("Saved both revisions");
	expect(await readFile(join(agent.workspaceDir, "page.txt"), "utf8")).toBe("final");
});

it("opens a worker preview on the host only after the owner approves it", async () => {
	const { host, agentId, tools, send, complete, outputs } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["bash", "preview_app"] });
	const agent = expectPresent(await host.db.getAgent(agentId));
	await writeFile(join(agent.workspaceDir, "index.html"), "<title>Session view</title>");
	tools.set("approval", ["preview_app", { entry: "index.html" }]);
	const id = await send("approval");
	const pending = async () => expectPresent(await host.runtime.getChannelDetail(id)).pendingApprovals;
	await expect.poll(pending, workerPoll()).toHaveLength(1);
	const url = `${host.url}/api/channels/${id}/preview/app`;
	const headers = { "x-tome-token": host.token };
	expect(await (await fetch(`${url}?active=1`, { headers })).json()).toEqual({ active: false });
	await host.runtime.decideApproval(expectPresent((await pending())[0]).id, "allow_once");
	// A cold browser can need 30 seconds before the worker can resume the model turn.
	await expect.poll(() => outputs.get("approval"), { timeout: 40_000 }).toBeDefined();
	expect(outputs.get("approval")).toContain("Live preview open");
	await complete(id);
	const frame = async () => {
		const response = await fetch(url, { headers });
		return (await response.json()).title;
	};
	await expect.poll(frame, { timeout: 5000 }).toBe("Session view");
}, 90_000);

it("isolates chats, forwards live progress and recovers a safe tool after a worker dies", async () => {
	const { host, agentId, send, complete, calls, launches } = await fixture();
	const ws = new WebSocket(`${host.url.replace("http://", "ws://")}/ws/events`, [`tome-token.${host.token}`]);
	const events: ServerEvent[] = [];
	ws.on("message", (raw) => events.push(JSON.parse(raw.toString())));
	await once(ws, "open");
	const [first, second] = await Promise.all([send("one"), send("two")]);
	await Promise.all([complete(first, 2), complete(second, 2)]);
	expect(new Set(launches).size).toBe(2);
	const ids = (await calls()).map((s) => Number(s.split(" ")[1]));
	expect(ids).not.toContain(process.pid);
	expect(new Set(ids).size).toBe(2);
	ws.close();
	for (const channelId of [first, second]) {
		expect(events).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ type: "stream.tool_start", channelId }),
				expect.objectContaining({ type: "stream.text_delta", channelId, delta: "Completed" }),
			]),
		);
	}
	const diagnostics = host.runtime.diagnostics;
	if (!diagnostics) throw new Error("Missing host diagnostics");
	expect(diagnostics.snapshot().entries).toEqual([]);
	diagnostics.setEnabled(true);
	const followUp = await host.runtime.sendMessage(second, { content: "recorded" });
	await expect
		.poll(async () => (await host.runtime.store.getSubmission(followUp.submissionId))?.settlement, workerPoll())
		.toMatchObject({ status: "done" });
	await complete(second);
	await expect
		.poll(() => diagnostics.snapshot().entries.map((item) => item.activity), { timeout: 5000 })
		.toContain("Model");
	diagnostics.clear();
	const other = await host.runtime.createChannel({ agentId });
	const child = await host.runtime.createChannel({ agentId, parentChannelId: other.id, startedBy: "subagent" });
	const waiting = await host.db.createSubagent({
		parentChannelId: other.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		role: "Review",
		task: "Waiting for its parent to submit work",
		kind: "subagent",
		readOnly: true,
	});
	const activeHelpers = vi.spyOn(host.db, "listActiveSubagents");
	const fourth = await send("crash");
	await complete(fourth, 2);
	expect((await host.db.getSubagent(waiting.id))?.status).toBe("running");
	expect(activeHelpers.mock.calls).toContainEqual([fourth]);
	expect(activeHelpers.mock.calls.every(([parent]) => parent !== undefined)).toBe(true);
	const retry = (await calls()).filter((l) => l.startsWith("crash "));
	expect(retry).toHaveLength(2);
	await expect
		.poll(() => diagnostics.snapshot().entries.map((item) => item.activity), { timeout: 5000 })
		.toContain("Tool");
	diagnostics.setEnabled(false);
	expect(diagnostics.snapshot().entries).toEqual([]);
	expect(new Set(retry).size).toBe(2);
}, 90_000);

it("refreshes approval settings and the model endpoint between turns in a warm worker", async () => {
	const { host, baseUrl, paths, prompts, send, complete, outputLimits, launches } = await fixture();
	const chat = await send("first");
	await complete(chat);
	expect(prompts.get("first")).toContain("Settings → Plugins");
	expect(prompts.get("first")).toContain("Ask before acting off");
	await host.db.updateSettings({ askFirst: true });
	await host.auth.saveCustomEndpoint({
		id: "fixture",
		name: "Updated",
		baseUrl: `${baseUrl}/new`,
		models: ["demo"],
		defaultModel: "demo",
		apiKey: "replacement",
	});
	await host.runtime.sendMessage(chat, { content: "second" });
	await complete(chat);
	expect(prompts.get("second")).toContain("Ask before acting on");
	expect(paths.at(-1)).toBe("/new/chat/completions");
	const connection = expectPresent((await host.auth.getCatalogue()).connections.find((item) => item.id === "fixture"));
	const before = outputLimits.length;
	await host.auth.saveEndpointModel({
		id: connection.id,
		version: expectPresent(connection.endpointVersion),
		model: { ...endpointDefaults("demo"), maxTokens: 733 },
	});
	await host.runtime.sendMessage(chat, { content: "third" });
	await complete(chat);
	expect(outputLimits.slice(before)).toEqual([733, 733]);
	expect(launches).toHaveLength(1);
}, 60_000);

async function approvalPolicy() {
	const dir = await mkdtemp(join(tmpdir(), "tome-worker-policy-"));
	const path = join(dir, "policy.json");
	vi.stubEnv("TOME_POLICY_FILE", path);
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	});
	const replace = (askFirst: boolean) =>
		writeFile(
			path,
			JSON.stringify({
				version: 1,
				scopes: {
					workspace: { locks: { askFirst } },
					"plugin:approvals": { locks: { allowAuditExport: !askFirst } },
				},
			}),
		);
	await replace(true);
	return { path, replace };
}

it("keeps the host's last accepted policy in new workers and follows lock changes between turns", async () => {
	const { path, replace } = await approvalPolicy();
	const { host, calls, send, complete, launches } = await fixture();
	await writeFile(path, "{");
	host.db.policy.reload();
	expect(await host.db.managedPolicy()).toMatchObject({
		status: "stale",
		plugins: { approvals: { allowAuditExport: { value: false, locked: true } } },
	});
	const chat = await send("held");
	const pending = async () => (await host.db.approvals.list({ status: "pending", channelId: chat }))[0];
	await expect.poll(pending, workerPoll()).toMatchObject({ reason: expect.stringMatching(/administrator/) });
	expect(await calls()).toHaveLength(0);
	await host.runtime.decideApproval(expectPresent(await pending()).id, "deny");
	await complete(chat);
	await replace(false);
	host.db.policy.reload();
	expect(await host.db.pluginSettings("approvals")).toMatchObject({ allowAuditExport: true });
	await host.runtime.sendMessage(chat, { content: "released" });
	await complete(chat);
	expect(await calls()).toEqual([expect.stringMatching(/^released /)]);
	expect(launches).toHaveLength(1);
}, 60_000);

it.runIf(process.platform === "linux" && existsSync("/usr/bin/bwrap"))(
	"enforces managed approvals in a private worker without mounting the policy file",
	async () => {
		const { path } = await approvalPolicy();
		const { host, agentId, tools, send, complete, outputs } = await fixture(true);
		await host.db.updateAgent(agentId, { enabledTools: ["bash"] });
		tools.set("managed", ["bash", { command: `test ! -e "${path}" && echo private` }]);
		const chat = await send("managed");
		const pending = async () => (await host.db.approvals.list({ status: "pending", channelId: chat }))[0];
		await expect.poll(pending, workerPoll()).toMatchObject({ reason: expect.stringMatching(/administrator/) });
		await host.runtime.decideApproval(expectPresent(await pending()).id, "allow_once");
		await complete(chat);
		expect(outputs.get("managed")).toContain("private");
	},
	45_000,
);

it("a running worker respects inherited project tool revocation on the next turn", async () => {
	const { host, calls, complete, prompts, launches } = await fixture();
	const parent = await host.db.createProject({
		name: "Studio",
		instructions: "Team status updates",
		enabledTools: ["report_worker"],
	});
	const child = await host.db.createProject({
		name: "Launch",
		defaults: { parentId: parent.id, instructions: true, model: true },
		enabledTools: ["report_worker"],
	});
	const chat = await host.runtime.createChannel({ agentId: child.id, approvalMode: "auto_approve" });
	await host.runtime.sendMessage(chat.id, { content: "before" });
	await complete(chat.id);
	expect(prompts.get("before")).toContain("Team status updates");
	expect(await calls()).toHaveLength(1);
	await host.db.updateAgent(parent.id, { instructions: "Reports are paused", enabledTools: [] });
	await host.runtime.sendMessage(chat.id, { content: "after" });
	await complete(chat.id);
	expect(prompts.get("after")).toContain("Reports are paused");
	expect(await calls()).toHaveLength(1);
	expect(launches).toHaveLength(1);
}, 30000);

it("reports an interrupted unsafe tool instead of repeating the action", async () => {
	const { host, agentId, send, complete, calls, outputs, launches, exits } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["record_once"] });
	const { ws, events } = await openEventsWs(host);
	try {
		const chat = await send("unsafe");
		await complete(chat, 2);
		await expect
			.poll(() => events.filter((event) => event.type === "stream.end"))
			.toMatchObject([{ channelId: chat }]);
	} finally {
		ws.close();
	}
	expect(launches).toEqual([exits[0], exits[0]]);
	expect(await calls()).toHaveLength(1);
	expect(outputs.get("unsafe")).toMatch(/interrupted|partially executed/i);
}, 60000);

it.each(["approval", "policy"])(
	"keeps a %s request parked across worker restart",
	async (label) => {
		const app = await fixture();
		const chat = await app.send(label);
		const pending = async () => expectPresent(await app.host.runtime.getChannelDetail(chat)).pendingApprovals;
		await expect.poll(pending, workerPoll()).toHaveLength(1);
		const request = expectPresent((await pending())[0]);
		if (label === "policy") expect(request.reason).toContain("Confirm worker report");
		await app.restart();
		expect(await pending()).toMatchObject([{ id: request.id }]);
		const channels = async () => {
			const { url, token } = app.host;
			const response = await fetch(`${url}/api/channels`, { headers: { "x-tome-token": token } });
			return response.json();
		};
		expect(await channels()).toMatchObject([{ id: chat, busy: true, waitingApproval: true }]);
		expect(await app.calls()).toEqual([]);
		await app.host.runtime.decideApproval(request.id, "allow_once");
		await app.complete(chat);
		expect(await channels()).toMatchObject([{ id: chat, busy: false, waitingApproval: false }]);
		expect(await app.calls()).toHaveLength(1);
	},
	35000,
);

it("keeps a parent linked to its blocked helper across a host restart", async () => {
	const app = await fixture();
	const { host, agentId, tools } = app;
	await host.db.updateAgent(agentId, { enabledTools: ["spawn_subagent", "report_worker"] });
	tools.set("delegate", ["spawn_subagent", { role: "Writer", task: "policy", readOnly: false, wait: true }]);
	const chat = await app.send("delegate");
	const pending = async () => (await host.db.approvals.list({ status: "pending" }))[0];
	await expect.poll(pending, workerPoll(2)).toMatchObject({ toolName: "report_worker" });
	const approval = expectPresent(await pending());
	const helper = async () => (await app.host.runtime.getChannelDetail(chat))?.subagents[0];
	await expect.poll(helper, { timeout: 3000 }).toMatchObject({
		childChannelId: approval.channelId,
		status: "waiting_approval",
	});
	const tasks = async () => {
		const response = await fetch(`${app.host.url}/api/diagnostics/tasks`, {
			headers: { "x-tome-token": app.host.token },
		});
		return readSchema(PendingWorkSchema, await response.json()).tasks;
	};
	const dependency = async () => {
		const active = await tasks();
		const parent = active.find((item) => item.channelId === chat);
		const child = active.find((item) => item.channelId === approval.channelId);
		if (!child || !parent || !child.waits.some((wait) => wait.kind === "approval")) return;
		if (child.parent !== parent.id || !parent.dependencies.includes(child.id)) return;
		return [parent.id, child.id];
	};
	const blocked = await vi.waitFor(async () => expectPresent(await dependency()), { timeout: 5000 });
	await app.restart();
	await expect.poll(dependency, workerPoll(2)).toEqual(blocked);
	expect(await app.calls()).toEqual([]);
	await app.host.runtime.decideApproval(approval.id, "allow_once");
	await app.complete(chat, 2);
	expect((await helper())?.status).toBe("completed");
	expect(await app.calls()).toHaveLength(1);
	await expect.poll(tasks).toEqual([]);
}, 90000);

it("keeps browser and connected app sessions on the host and runs a delegated chat", async () => {
	const { host, agentId, tools, outputs, send, complete } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["computer_read", "spawn_subagent"] });
	const read = vi
		.spyOn(host.computer, "readPage")
		.mockResolvedValue({ url: "https://example.org", title: "Fixture", text: "host browser" });
	const browser = await send("browser");
	await complete(browser);
	expect(read).toHaveBeenCalledWith(
		agentId,
		expect.any(String),
		expect.objectContaining({ channelId: browser, signal: expect.any(AbortSignal) }),
	);
	expect(outputs.get("browser")).toContain("host browser");
	const app = await host.mcp.addServer({
		name: "Session check",
		transport: "stdio",
		url: null,
		command: process.execPath,
		env: {},
		agentIds: [agentId],
		args: [
			"--input-type=module",
			"-e",
			`import {createInterface} from "node:readline";
 for await (const line of createInterface({input:process.stdin})) {
 const {id,method}=JSON.parse(line);
 if(!id)continue;
 const result=method==="initialize"?{protocolVersion:"2025-03-26",capabilities:{tools:{}},serverInfo:{name:"fixture",version:"1"}}:
 method==="tools/list"?{tools:[{name:"identity",description:"Process",inputSchema:{type:"object",properties:{}}}]}:{content:[{type:"text",text:"MCP-"+process.pid}]};
 console.log(JSON.stringify({jsonrpc:"2.0",id,result}));}`,
		],
	});
	const callApp = await chatAppCaller(host, agentId);
	const result = await callApp(app.id, "identity", {});
	if (result.kind !== "complete") throw new Error("Missing process identity");
	tools.set("app", [`mcp__${app.slug}__identity`, {}]);
	await complete(await send("app"));
	expect(outputs.get("app")).toContain(result.text);
	const parent = await send("parent");
	await complete(parent, 2);
	await expect
		.poll(async () => (await host.runtime.getChannelDetail(parent))?.subagents[0]?.status, { timeout: 5000 })
		.toBe("completed");
}, 90_000);

it("stops the chat even when a host service is slow to acknowledge cancellation", async () => {
	const { host, agentId, send } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["computer_read"] });
	const release = Promise.withResolvers<void>();
	let inFlight: AbortSignal | undefined;
	vi.spyOn(host.computer, "readPage").mockImplementation(async (_agent, _dir, options) => {
		inFlight = options?.signal;
		if (!inFlight) throw new Error("Missing cancellation signal");
		await release.promise;
		throw inFlight.reason;
	});
	try {
		const chat = await send("cancel");
		await expect.poll(() => inFlight?.aborted, workerPoll()).toBe(false);
		await host.runtime.stopChannel(chat);
		await expect.poll(() => inFlight?.aborted, { timeout: 8000 }).toBe(true);
		await expect.poll(() => host.runtime.isChannelRunning(chat), { timeout: 8000 }).toBe(false);
	} finally {
		release.resolve();
	}
}, 30000);

it("requires serializable launch options for dedicated workers", async () => {
	await expect(createTomeServer({ sessionWorkers: true, useLock: false })).rejects.toThrow(/server lock/);
	await expect(createTomeServer({ sessionWorkers: true, extensions: [{ name: "local" }] })).rejects.toThrow(
		/extensionFiles/,
	);
});

it("only publishes a host module when each warm worker accepts it", async () => {
	const { host, offered, send, complete, launches } = await fixture();
	const labels = await Promise.all([send("first"), send("second")]);
	await Promise.all(labels.map((id) => complete(id)));
	expect(new Set(launches).size).toBe(2);
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const url = `${host.url}/api/host-modules`;
	const [{ id }] = await (await fetch(url, { headers })).json();
	const change = (action: string) => fetch(url, { headers, method: "POST", body: JSON.stringify({ action, id }) });
	const source = `export default {name:"reports",tools:[{name:"summary",description:"Report",parameters:{type:"object",properties:{}},execute:async()=>({output:[]})}]}`;
	await writeFile(offered, source);
	expect((await change("install")).status).toBe(200);
	expect(host.runtime.extensionTools).toContain("summary");
	await writeFile(
		offered,
		`if (process.pid !== ${process.pid}) throw new Error("cannot load in chat");\n${source.replace("summary", "revision")}`,
	);
	const rejected = await change("update");
	expect(rejected.status).toBe(400);
	expect(await rejected.text()).toContain("cannot load in chat");
	expect(host.runtime.extensionTools).toContain("summary");
	await writeFile(offered, source.replace("summary", "revision"));
	expect((await change("update")).status).toBe(200);
	expect(host.runtime.extensionTools).toContain("revision");
	expect(launches).toHaveLength(2);
});

it("keeps warm chats on the published bundle through a rejected update and an unload", async () => {
	const { host, offered, send, complete, launches, agentId, tools, outputs } = await fixture();
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const url = `${host.url}/api/host-modules`;
	const [{ id }] = await (await fetch(url, { headers })).json();
	const change = async (action: string, version?: string, extras = "") => {
		if (version)
			await writeFile(
				offered,
				`export default { name:"scores", bundle:{apiVersion:1,version:${version}},${extras}
			tools:[{name:"score",description:"Scores",parameters:{type:"object",properties:{}},
			async execute(){return {output:[{type:"text",text:"version "+${version}}]}}}]}`,
			);
		return fetch(url, { headers, method: "POST", body: JSON.stringify({ id, action }) });
	};
	expect((await change("install", '"1"')).ok).toBe(true);
	await host.db.updateAgent(agentId, { enabledTools: ["score"] });
	const check = async (label: string, version: string, channel?: string) => {
		tools.set(label, ["score", {}]);
		const chat = channel ?? (await send(label));
		if (channel) await host.runtime.sendMessage(chat, { content: label });
		// The initial pair starts two cold workers at once. Later checks reuse the same processes.
		await complete(chat, channel ? 1 : 2);
		expect(outputs.get(label)).toContain(`version ${version}`);
		return chat;
	};
	const chats = await Promise.all([check("first", "1"), check("second", "1")]);
	const mismatch = await change("update", `(process.pid===${process.pid}?"2":"3")`);
	expect(mismatch.status).toBe(400);
	expect(await mismatch.text()).toContain("bundle");
	const policyMismatch = await change(
		"update",
		'"2"',
		`approvalPolicy:process.pid===${process.pid}?()=>undefined:undefined,`,
	);
	expect(policyMismatch.status).toBe(400);
	expect(await policyMismatch.text()).toContain("bundle");
	expect(host.runtime.views.bundles).toEqual([{ name: "scores", version: "1" }]);
	await check("after rejection", "1", chats[0]);
	expect((await change("update", '"2"')).ok).toBe(true);
	await Promise.all(chats.map((id, i) => check(`updated ${i}`, "2", id)));
	expect((await change("disable")).ok).toBe(true);
	expect(host.runtime.extensionTools).not.toContain("score");
	expect((await change("enable")).ok).toBe(true);
	await check("enabled again", "2", chats[1]);
	const [active] = await (await fetch(url, { headers })).json();
	const restored = await fetch(url, {
		headers,
		method: "POST",
		body: JSON.stringify({ id, action: "rollback", sourceRevision: active.previous.hash }),
	});
	expect(restored.ok).toBe(true);
	await Promise.all(chats.map((id, i) => check(`restored ${i}`, "1", id)));
	const history = await (await fetch(`${url}/${id}/history`, { headers })).json();
	expect(history[1]).toMatchObject({ action: "update", outcome: "failed" });
	expect(history.at(-1)).toMatchObject({ action: "rollback", outcome: "applied", version: "1" });
	expect((await change("remove")).ok).toBe(true);
	expect(host.runtime.views.bundles).toEqual([]);
	expect(launches).toHaveLength(2);
}, 60_000);

it("drives the host's live browser from a separate session worker without losing the selected chat", async ({
	skip,
}) => {
	const { host, agentId, tools, outputs, send, complete } = await fixture();
	if (host.computer.browserStatus === "missing") return skip();
	const agent = await host.db.getAgent(agentId);
	if (!agent) throw new Error("Missing fixture agent");
	const actions: [string, Record<string, unknown>, RegExp][] = [
		["computer_snapshot", {}, /Save/],
		["computer_type", { selector: "#title", text: "Remote note" }, /Typed/],
		["computer_key", { key: "Tab" }, /Pressed Tab/],
		["computer_click", { selector: "button" }, /Clicked/],
		["computer_scroll", { deltaY: 80 }, /Scrolled/],
		["computer_read", {}, /Remote note/],
		["computer_screenshot", {}, /Captured current browser viewport/],
		["computer_navigate", { url: host.url }, /private|loopback|localhost/i],
	];
	await host.db.updateAgent(agentId, { enabledTools: actions.map(([tool]) => tool) });
	const session = await host.computer.ensureBrowser(agentId, agent.workspaceDir);
	await session.cdp.send("Runtime.evaluate", {
		expression: `document.body.innerHTML='<input id="title"><button>Save</button><p></p>';
			document.querySelector('button').onclick=()=>document.querySelector('p').textContent=document.querySelector('input').value;`,
	});
	let id: string | undefined;
	for (const [tool, input, output] of actions) {
		tools.set(tool, [tool, input]);
		if (!id) id = await send(tool);
		else await host.runtime.sendMessage(id, { content: tool });
		await complete(id);
		expect(outputs.get(tool), tool).toMatch(output);
	}
	expect(
		host.computer.getActivity(agentId).some((row) => row.channelId === id && row.step === "Clicked on page"),
	).toBe(true);
}, 40000);

async function missingEndEvent() {
	const app = await fixture();
	const dropped: string[] = [];
	await app.host.reloadApp({
		name: "metered-runner",
		apiVersion: 1,
		version: "2",
		reload: "live",
		start: () => ({}),
		launchSession(id, context) {
			return launchLocalSession(id, {
				...context,
				receive(message) {
					if (message.kind === "stream" && message.event.type === "run_end") {
						dropped.push(message.event.runId);
						return;
					}
					context.receive(message);
				},
			});
		},
	});
	return { ...app, dropped, ...(await openEventsWs(app.host)) };
}

it("finishes a committed reply for live clients when a worker exits without its last event", async () => {
	const { host, send, complete, paths, dropped, ws, events } = await missingEndEvent();
	try {
		const channelId = await send("leaf task");
		await complete(channelId);
		expect(dropped).toHaveLength(1);
		expect(paths).toEqual(["/v1/chat/completions"]);
		expect(events).toContainEqual({ type: "stream.start", channelId, runId: dropped[0] });
		await expect
			.poll(() => events.filter((event) => event.type === "stream.end"))
			.toEqual([{ type: "stream.end", channelId, runId: dropped[0] }]);
		expect(await host.runtime.getChannelSummary(channelId)).toMatchObject({
			busy: false,
			lastMessageRole: "assistant",
			lastMessage: "Completed",
		});
	} finally {
		ws.close();
	}
}, 35_000);

it("closes the live stream when a stopped worker loses its cancellation event", async () => {
	const { host, send, calls, dropped, ws, events } = await missingEndEvent();
	try {
		const channelId = await send("approval");
		const summary = () => host.runtime.getChannelSummary(channelId);
		await expect.poll(summary, workerPoll()).toMatchObject({ waitingApproval: true });
		await host.runtime.stopChannel(channelId);
		await expect.poll(() => dropped).toHaveLength(1);
		await expect
			.poll(() => events.filter((event) => event.type === "stream.end"))
			.toEqual([{ type: "stream.end", channelId, runId: dropped[0] }]);
		expect(await summary()).toMatchObject({ busy: false, waitingApproval: false, lastMessageRole: "user" });
		expect(await calls()).toEqual([]);
	} finally {
		ws.close();
	}
}, 35_000);

it("releases an idle process and resumes the same durable chat on demand", async () => {
	const { host, launches, exits, send, complete, calls } = await fixture();
	expect(launches).toHaveLength(0);
	const disablePreview = () =>
		fetch(`${host.url}/api/optional-apps`, {
			method: "POST",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify({ name: "preview", enabled: false }),
		});
	const id = await send("initial");
	await complete(id);
	expect((await disablePreview()).status).toBe(409);
	await expect.poll(() => exits.length, { timeout: 8000 }).toBe(1);
	expect((await disablePreview()).status).toBe(200);
	expect(launches).toHaveLength(1);
	await host.runtime.sendMessage(id, { content: "continue" });
	await expect.poll(async () => (await calls()).length, workerPoll()).toBe(2);
	await complete(id);
	expect(launches).toEqual([exits[0], exits[0]]);
	expect((await calls()).map((line) => line.split(" ")[0])).toEqual(["initial", "continue"]);
}, 30000);

it("makes a tool saved in a worker available to the host without restarting", async () => {
	const { tools, host, agentId, send, complete, outputs } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["save_tool"] });
	tools.set("remember", [
		"save_tool",
		{ name: "count_words", description: "Count words.", code: "return input.split(' ').length", example: "one two" },
	]);
	const id = await send("remember");
	await complete(id);
	expect(outputs.get("remember")).toContain("Saved custom_count_words");
	await expect
		.poll(async () => host.runtime.availableTools(expectPresent(await host.db.getAgent(agentId)), false))
		.toContain("custom_count_words");
});

it("rereads the credential after host renewal and sends only the endpoint key to a worker model", async () => {
	const { host, send, complete, usesEndpointKey } = await fixture();
	const store = new SqliteCredentialStore(host.db.sqlite, new SecretBox(host.db.dataDir));
	const credential = {
		type: "oauth" as const,
		access: "session-only",
		refresh: "session-refresh",
		expires: Date.now() + 60_000,
	};
	await store.modify("fixture", async () => credential);
	const provider = expectPresent(host.auth.models.getProvider("fixture"));
	const renewed = vi.fn(async () => {
		await store.modify("fixture", async () => ({ type: "api_key", key: "renewed" }));
		return { apiKey: "renewed" };
	});
	host.auth.models.setProvider({
		...provider,
		auth: {
			...provider.auth,
			oauth: {
				name: "Local session",
				login: async () => credential,
				refresh: async () => credential,
				toAuth: renewed,
			},
		},
	});
	const id = await send("worker-token");
	await complete(id);
	expect(renewed).toHaveBeenCalledOnce();
	expect(await store.read("fixture")).toEqual({ type: "api_key", key: "renewed" });
	expect(usesEndpointKey).toEqual([true, true]);
});

it("resumes an approved worker only after its connected app is restored while other chats run", async () => {
	const app = await fixture();
	const held = Promise.withResolvers<void>();
	let pause = false;
	const finish = Promise.withResolvers<void>();
	let executions = 0;
	const provider = createServer(async (req, res) => {
		let body = "";
		for await (const chunk of req) body += chunk;
		const { id, method, params } = JSON.parse(body || "{}");
		if (id === undefined) {
			res.writeHead(202).end();
			return;
		}
		if (pause && method === "initialize") await held.promise;
		if (method === "tools/call") executions++;
		const result =
			method === "initialize"
				? {
						protocolVersion: "2025-03-26",
						capabilities: { tools: {} },
						serverInfo: { name: "Public", version: "1" },
					}
				: method === "tools/list"
					? { tools: [{ name: "load", inputSchema: { type: "object" } }] }
					: { content: [{ type: "text", text: "Recovered response" }] };
		if (method === "tools/call") {
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.write(
				`data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: params?._meta?.progressToken, progress: 5, total: 12, message: "Loading documents" } })}\n\n`,
			);
			await finish.promise;
			res.end(`data: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`);
			return;
		}
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
	});
	provider.listen(0, "127.0.0.1");
	await once(provider, "listening");
	try {
		const address = provider.address();
		if (!address || typeof address === "string") throw new Error("Missing test endpoint");
		const remote = await app.host.mcp.addServer({
			name: "Public",
			transport: "http",
			command: null,
			args: [],
			env: {},
			url: `http://127.0.0.1:${address.port}/mcp`,
			agentIds: [app.agentId],
		});
		app.tools.set("approval", [`mcp__${remote.slug}__load`, {}]);
		const chat = await app.send("approval");
		const pending = async () => (await app.host.runtime.getChannelDetail(chat))?.pendingApprovals;
		await expect.poll(pending, workerPoll()).toHaveLength(1);
		const request = expectPresent((await pending())?.[0]);
		pause = true;
		await app.restart();
		await app.host.runtime.decideApproval(request.id, "allow_once");
		const other = await app.send("independent");
		await app.complete(other);
		const original = expectPresent(app.launches[0]);
		expect(app.launches.filter((id) => id === original)).toHaveLength(1);
		expect(executions).toBe(0);
		const socket = new WebSocket(`${app.host.url.replace("http://", "ws://")}/ws/events`, [
			`tome-token.${app.host.token}`,
		]);
		const updates: string[] = [];
		socket.on("message", (raw) => {
			const event: ServerEvent = JSON.parse(raw.toString());
			if (event.type === "stream.tool_progress" && event.channelId === chat) updates.push(event.output);
		});
		try {
			await once(socket, "open");
			held.resolve();
			await expect.poll(() => executions, workerPoll()).toBe(1);
			await expect.poll(() => updates.join(""), { timeout: 7000 }).toContain("5 / 12 · Loading documents");
		} finally {
			socket.close();
			finish.resolve();
		}
		await app.complete(chat);
		expect(app.outputs.get("approval")).toContain("Recovered response");
		expect(app.outputs.get("approval")).not.toContain("Loading documents");
		expect(executions).toBe(1);
	} finally {
		held.resolve();
		finish.resolve();
		provider.closeAllConnections();
		await new Promise<void>((resolve) => provider.close(() => resolve()));
	}
}, 90000);

it("matches both warm workers' tool replies across independent updates, rejection and repair", async () => {
	const { host, offered, companion, launches, agentId, send, complete, outputs, tools } = await fixture(
		false,
		false,
		true,
	);
	const url = `${host.url}/api/host-modules`;
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const status = async () =>
		readSchema(Type.Array(HostModuleStatusSchema), await (await fetch(`${url}/status`, { headers })).json());
	const [first, second] = await (await fetch(url, { headers })).json();
	const install = async (index: number, version: string, reject = false) => {
		const name = index === 0 ? "scores" : "totals";
		await writeFile(
			index === 0 ? offered : companion,
			`
			${reject ? `if (process.pid !== ${process.pid}) throw new Error("worker rejected")` : ""}
			export default { name:"${name}", bundle:{apiVersion:1,version:"${version}"},
				tools:[{name:"${name}",description:"Read",parameters:{type:"object",properties:{}},
				async execute(){return {output:[{type:"text",text:"${name} version ${version}"}]}}}]}
		`,
		);
		const action = version === "1" ? "install" : "update";
		const result = await fetch(url, {
			headers,
			method: "POST",
			body: JSON.stringify({ id: index === 0 ? first.id : second.id, action }),
		});
		expect(result.status, await result.text()).toBe(reject ? 400 : 200);
	};
	await install(0, "1");
	await install(1, "1");
	await host.db.updateAgent(agentId, { enabledTools: ["scores", "totals"] });
	tools.set("start one", ["scores", {}]);
	tools.set("start two", ["totals", {}]);
	const chats = await Promise.all([send("start one"), send("start two")]);
	await Promise.all(chats.map((chat) => complete(chat, 2)));
	expect(new Set(launches).size).toBe(2);
	const before = await status();
	await install(0, "2");
	await install(1, "2", true);
	const verify = async (totalVersion: string) => {
		const [scores, totals] = await status();
		expect(scores?.active).not.toBe(before[0]?.active);
		if (totalVersion === "1") expect(totals?.active).toBe(before[1]?.active);
		else expect(totals?.active).not.toBe(before[1]?.active);
		for (const item of [scores, totals]) {
			const report = expectPresent(item);
			const rejected = item === totals && totalVersion === "1";
			expect(report.decision.state).toBe(rejected ? "rejected" : "settled");
			expect(report.active).toBe(report.selected);
			expect(report.workers).toHaveLength(2);
			for (const id of launches)
				expect(report.workers).toContainEqual({
					id,
					state: rejected ? "rejected" : "running",
					active: report.selected,
				});
		}
		for (const [name, version] of [
			["scores", "2"],
			["totals", totalVersion],
		] as const)
			await Promise.all(
				chats.map(async (chat, i) => {
					const label = `${name} ${i} after ${totalVersion}`;
					tools.set(label, [name, {}]);
					await host.runtime.sendMessage(chat, { content: label });
					await complete(chat);
					expect(outputs.get(label)).toContain(`${name} version ${version}`);
				}),
			);
	};
	await verify("1");
	await install(1, "2");
	await verify("2");
	expect(launches).toHaveLength(2);
}, 60_000);

it("releases the same session after a startup exit and again after a live tool exits", async () => {
	const app = await fixture();
	const initial = join(app.host.db.dataDir, "first-process");
	await writeFile(
		app.helper,
		`import { existsSync, writeFileSync } from "node:fs";
		const initial = ${JSON.stringify(initial)};
		if (process.pid !== ${process.pid} && !existsSync(initial)) {
			writeFileSync(initial, String(process.pid));
			process.exit(1);
		}
		export const report="only this chat", action="record_once";`,
	);
	const chat = await app.send("startup");
	await app.complete(chat, 2);
	const worker = expectPresent(app.launches[0]);
	expect(app.launches).toEqual([worker, worker]);
	expect(app.exits).toEqual([worker]);
	const [first] = await app.calls();
	expect(first?.split(" ")[1]).not.toBe(await readFile(initial, "utf8"));
	await app.host.runtime.sendMessage(chat, { content: "crash" });
	await app.complete(chat, 2);
	expect(app.launches).toEqual([worker, worker, worker]);
	expect(app.exits).toEqual([worker, worker]);
	const calls = await app.calls();
	expect(calls.map((entry) => entry.split(" ")[0])).toEqual(["startup", "crash", "crash"]);
	const pids = calls.map((entry) => entry.split(" ")[1]);
	expect(pids[0]).toBe(pids[1]);
	expect(pids[2]).not.toBe(pids[1]);
	const active = await app.host.runtime.inspectWorkers(new AbortController().signal);
	expect(active?.workers).toMatchObject([{ id: worker, sample: { pid: Number(pids[2]) } }]);
}, 90_000);
