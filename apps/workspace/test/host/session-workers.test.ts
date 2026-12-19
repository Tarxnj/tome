import { expectPresent } from "../../../../test/expect-present.ts";
import { launchLocalSession } from "../../src/workers/session-workers.js";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, realpath, readFile, rm, writeFile, symlink, mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect, vi, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import type { ServerEvent } from "@tome/shared";
import { chatFolder, requireIsolation } from "../../src/workers/workspace-isolation.js";
import { createTomeServer } from "../../src/http/http-server.js";

async function fixture(isolateWorkspaces = false) {
	const dir = await mkdtemp(join(tmpdir(), "tome-workers-"));
	const bundle = join(dir, "extensions", "reports");
	await mkdir(bundle, { recursive: true });
	const path = join(bundle, "worker.mjs");
	const offered = join(dir, "offered.mjs");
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
	const outputs = new Map<string, string>();
	const prompts = new Map<string, string>();
	const tools = new Map<string, [string, Record<string, unknown>]>([
		["unsafe", ["record_once", { label: "unsafe" }]],
		["browser", ["computer_read", {}]],
		["cancel", ["computer_read", {}]],
		["parent", ["spawn_subagent", { role: "Reader", task: "leaf task", readOnly: true, wait: true }]],
	]);
	const model = createServer(async (req, res) => {
		paths.push(req.url ?? "");
		let body = "";
		for await (const chunk of req) body += chunk;
		const { messages } = JSON.parse(body);
		const last = messages.at(-1);
		const attachment = last.role === "user" && messages.at(-2)?.role === "tool" && Array.isArray(last.content);
		const history = attachment ? messages.slice(0, -1) : messages;
		const input = history.findLast((m: { role: string }) => m.role === "user").content;
		const label = typeof input === "string" ? input : input[0].text;
		prompts.set(label, JSON.stringify(messages.filter((m: { role: string }) => m.role === "system")));
		const done = history.at(-1).role === "tool" || label.includes("leaf task");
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
			appExtensions: isolateWorkspaces
				? []
				: [
						{
							name: "metered-runner",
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
			offeredExtensions: isolateWorkspaces ? [] : [offered],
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
				{ timeout: workerStarts * 20_000, interval: 100 },
			)
			.toEqual({ content: "Completed", running: false });
	};
	return {
		offered,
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
		paths,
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
	"keeps files private across chats, including shell commands, and reopens the same files",
	async () => {
		const app = await fixture(true);
		const { agentId, tools, outputs, send, complete } = app;
		await app.host.db.updateAgent(agentId, {
			enabledTools: ["bash", "read", "write", "send_file", "report_worker", "spawn_subagent"],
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
		expect(await ask("inspect", "report_worker", { label: "inspect" })).toContain("only this chat");
		const replacement = join(app.host.db.dataDir, "update.mjs");
		await writeFile(replacement, 'export const report="new helper", action="record_reloaded"');
		await rename(replacement, app.helper);
		await expect.poll(() => app.host.runtime.extensionTools, { timeout: 5000 }).toContain("record_reloaded");
		await expect
			.poll(() => ask("refresh", "report_worker", { label: "inspect" }), { timeout: 5000 })
			.toContain("new helper");
		expect(await ask("share", "send_file", { path: "note.txt" })).toContain("Shared file");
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

it("opens a worker preview on the host only after the owner approves it", async () => {
	const { host, agentId, tools, send, complete, outputs } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["bash", "preview_app"] });
	const agent = expectPresent(await host.db.getAgent(agentId));
	await writeFile(join(agent.workspaceDir, "index.html"), "<title>Session view</title>");
	tools.set("approval", ["preview_app", { entry: "index.html" }]);
	const id = await send("approval");
	const pending = async () => expectPresent(await host.runtime.getChannelDetail(id)).pendingApprovals;
	await expect.poll(pending, { timeout: 12000 }).toHaveLength(1);
	const url = `${host.url}/api/channels/${id}/preview/app`;
	const headers = { "x-tome-token": host.token };
	expect(await (await fetch(`${url}?active=1`, { headers })).json()).toEqual({ active: false });
	await host.runtime.decideApproval(expectPresent((await pending())[0]).id, "allow_once");
	await complete(id);
	expect(outputs.get("approval")).toContain("Live preview open");
	const frame = async () => {
		const response = await fetch(url, { headers });
		return (await response.json()).title;
	};
	await expect.poll(frame, { timeout: 5000 }).toBe("Session view");
});

it("isolates chats, forwards live progress and recovers a safe tool after a worker dies", async () => {
	const { host, send, complete, calls, launches } = await fixture();
	const ws = new WebSocket(`${host.url.replace("http://", "ws://")}/ws/events`, [`tome-token.${host.token}`]);
	const events: ServerEvent[] = [];
	ws.on("message", (raw) => events.push(JSON.parse(raw.toString())));
	await once(ws, "open");
	const [first, second] = await Promise.all([send("one"), send("two")]);
	await Promise.all([complete(first), complete(second)]);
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
	await host.runtime.sendMessage(second, { content: "recorded" });
	await complete(second);
	await expect
		.poll(() => diagnostics.snapshot().entries.map((item) => item.activity), { timeout: 5000 })
		.toContain("Model");
	diagnostics.clear();
	const fourth = await send("crash");
	await complete(fourth, 2);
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
	const { host, baseUrl, paths, prompts, send, complete } = await fixture();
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
}, 20000);

it("reports an interrupted unsafe tool instead of repeating the action", async () => {
	const { host, agentId, send, complete, calls, outputs } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["record_once"] });
	const chat = await send("unsafe");
	await complete(chat);
	expect(await calls()).toHaveLength(1);
	expect(outputs.get("unsafe")).toMatch(/interrupted|partially executed/i);
}, 30000);

it.each(["approval", "policy"])(
	"keeps a %s request parked across worker restart",
	async (label) => {
		const app = await fixture();
		const chat = await app.send(label);
		const pending = async () => expectPresent(await app.host.runtime.getChannelDetail(chat)).pendingApprovals;
		await expect.poll(pending, { timeout: 12000 }).toHaveLength(1);
		const request = expectPresent((await pending())[0]);
		if (label === "policy") expect(request.reason).toContain("Confirm worker report");
		await app.restart();
		expect(await pending()).toMatchObject([{ id: request.id }]);
		expect(await app.calls()).toEqual([]);
		await app.host.runtime.decideApproval(request.id, "allow_once");
		await app.complete(chat);
		expect(await app.calls()).toHaveLength(1);
	},
	35000,
);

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
	const { text } = await host.mcp.callTool(app.id, "identity", {});
	tools.set("app", [`mcp__${app.slug}__identity`, {}]);
	await complete(await send("app"));
	expect(outputs.get("app")).toContain(text);
	const parent = await send("parent");
	await complete(parent, 2);
	await expect
		.poll(async () => (await host.runtime.getChannelDetail(parent))?.subagents[0]?.status, { timeout: 5000 })
		.toBe("completed");
}, 90_000);

it("cancels in-flight host services when a chat stops", async () => {
	const { host, agentId, send } = await fixture();
	await host.db.updateAgent(agentId, { enabledTools: ["computer_read"] });
	let inFlight: AbortSignal | undefined;
	vi.spyOn(host.computer, "readPage").mockImplementation(async (_agent, _dir, options) => {
		inFlight = options?.signal;
		if (!inFlight) throw new Error("Missing cancellation signal");
		await new Promise<void>((resolve) =>
			expectPresent(inFlight).addEventListener("abort", () => resolve(), { once: true }),
		);
		throw inFlight.reason;
	});
	const chat = await send("cancel");
	await expect.poll(() => inFlight?.aborted, { timeout: 10000 }).toBe(false);
	await host.runtime.stopChannel(chat);
	await expect.poll(() => inFlight?.aborted, { timeout: 8000 }).toBe(true);
	await expect.poll(() => host.runtime.isChannelRunning(chat), { timeout: 8000 }).toBe(false);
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
		await complete(chat);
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
}, 30000);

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
	await expect.poll(async () => (await calls()).length, { timeout: 10000 }).toBe(2);
	await complete(id);
	expect(launches).toEqual([exits[0], exits[0]]);
	expect((await calls()).map((line) => line.split(" ")[0])).toEqual(["initial", "continue"]);
}, 30000);
