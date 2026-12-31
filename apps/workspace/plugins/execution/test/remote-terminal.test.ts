import { PassThrough } from "node:stream";
import { remoteChatTerminals } from "../server/terminals.js";
import { SshMachine, TerminalSessions } from "@tome/environments/node";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";
import { readSchema, TerminalUpdateSchema, type Agent } from "@tome/shared";
import { WebSocket } from "ws";
import { expect, it, vi, onTestFinished } from "vitest";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

const supported =
	["linux", "darwin"].includes(process.platform) &&
	existsSync(new URL("../../../../../packages/environments/dist/native/manifest.json", import.meta.url));

it.skipIf(!supported)(
	"joins the agent PTY from two viewers, resumes only new bytes and revokes the live grant",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		vi.stubEnv("TOME_REMOTE_TMUX", undefined);
		onTestFinished(() => {
			vi.unstubAllEnvs();
		});
		const { server, api, dataDir, faux } = await startServer();
		const cwd = join(dataDir, "project");
		mkdirSync(cwd);
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
		writeFileSync(
			join(dataDir, "ssh"),
			`#!/bin/sh
for arg do :; done
case "$arg" in
 "if command -v node"*) exit 0;;
esac
export SHELL=/bin/sh HOME="$(dirname "$0")"
exec /bin/sh -c "$arg"
`,
			{ mode: 0o700 },
		);
		vi.stubEnv("PATH", `${dataDir}:${process.env.PATH}`);
		await server.db.changeTools("agent-tome", { remote_command: true, terminal: true });
		const { data: project } = await api<Agent>("/api/projects", {
			method: "POST",
			body: JSON.stringify({ base: "agent-tome", machine: "studio", name: "Remote shell" }),
		});
		await server.db.changeTools(project.id, { terminal: true, remote_command: true });
		const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
		const use = async (action: string, extra: Record<string, string> = {}) => {
			faux.setResponses([
				fauxAssistantMessage([scriptCall("terminal", { action, name: "build", ...extra }, action)]),
				fauxAssistantMessage("Done"),
			]);
			await server.runtime.sendMessage(chat.id, { content: "Inspect the remote terminal." });
			await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
			const detail = await server.runtime.getChannelDetail(chat.id);
			return detail?.messages.flatMap((m) => m.toolCalls ?? []).findLast((call) => call.id === action)?.result;
		};
		const query = `agentId=${project.id}&channelId=${chat.id}`;
		const list = () => api<string[]>(`/api/terminals?${query}`);
		const peers = new Set<WebSocket>();
		const connect = async (instance = "", offset = 0, name = "build") => {
			const url = `${server.url.replace("http:", "ws:")}/ws/computers/${project.id}/terminal?${query}&session=${name}&stream=bytes&instance=${instance}&offset=${offset}`;
			const ws = new WebSocket(url, [`tome-token.${server.token}`]);
			peers.add(ws);
			const view = { id: "", text: "", position: offset, ready: false, ended: false, revoked: false };
			ws.on("message", (raw, binary) => {
				if (binary) {
					view.text += raw.toString();
					view.position += Buffer.byteLength(raw.toString());
					return;
				}
				const update = readSchema(TerminalUpdateSchema, JSON.parse(raw.toString()));
				if (update.type === "scrollback") {
					view.id = update.id;
					view.position = update.offset;
				}
				if (update.type === "ready") view.ready = true;
				if (update.type === "ended") view.ended = true;
				if (update.type === "revoked") view.revoked = true;
			});
			await once(ws, "open", { signal: AbortSignal.timeout(6000) });
			return { ws, view };
		};
		try {
			expect(await use("open", { command: "stty -echo; printf 'OWNER_%s\\n' $$", pattern: "OWNER_" })).toContain(
				"OWNER_",
			);
			expect((await list()).data).toEqual(["build"]);
			const remote = expectPresent(await server.runtime.remoteWorkspace(project, chat.id));
			const shells = remoteChatTerminals(server.db, chat.id, remote.env);
			const first = await connect();
			const second = await connect();
			await expect.poll(() => first.view.text).toMatch(/OWNER_\d+/);
			await expect.poll(() => second.view.text).toMatch(/OWNER_\d+/);
			expect(first.view.id).toBe(second.view.id);
			await expect.poll(() => first.view.ready).toBe(true);
			await expect.poll(() => second.view.ready).toBe(true);
			const pid = first.view.text.match(/OWNER_(\d+)/)?.[1];
			first.ws.send(JSON.stringify({ type: "input", data: "echo ONE_$$ >> count; echo ONE_$$\r" }));
			await expect.poll(() => second.view.text).toContain(`ONE_${pid}`);
			await expect.poll(() => first.view.text).toContain(`ONE_${pid}`);
			first.ws.terminate();
			const marker = first.view.position;
			second.ws.send(JSON.stringify({ type: "input", data: "echo NEXT_$$\r" }));
			await expect.poll(() => second.view.text).toContain(`NEXT_${pid}`);
			const resumed = await connect(first.view.id, marker);
			await expect.poll(() => resumed.view.text).toContain(`NEXT_${pid}`);
			expect(resumed.view.text).not.toContain("ONE_");
			expect(resumed.view.id).toBe(first.view.id);
			expect(readFileSync(join(cwd, "count"), "utf8")).toBe(`ONE_${pid}\n`);
			const stale = await connect("0".repeat(32), 0);
			await expect.poll(() => stale.view.ended).toBe(true);
			expect(stale.view.text).toBe("");
			const personal = await connect("", 0, "");
			await expect.poll(() => personal.view.ready).toBe(true);
			const deny = { all: false, adminsOnly: false };
			const access = { read: deny, upload: deny, write: deny, terminal: deny };
			const revoke = await api("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({ machine: "studio", revision: 0, agents: [project.id], access }),
			});
			expect(revoke.status).toBe(200);
			for (const peer of [resumed, second, personal]) {
				await expect.poll(() => peer.view.revoked).toBe(true);
				await expect.poll(() => peer.ws.readyState).toBe(WebSocket.CLOSED);
			}
			expect((await list()).status).toBe(403);
			await expect(connect(first.view.id, marker)).rejects.toThrow(/403/);
			await expect(connect("", 0, "")).rejects.toThrow(/403/);
			await expect.poll(() => shells.list()).toEqual([]);
			const restore = await api("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({
					machine: "studio",
					revision: 1,
					agents: [project.id],
					access: { ...access, terminal: { all: true, adminsOnly: false } },
				}),
			});
			expect(restore.status).toBe(200);
			await shells.open("build");
			const replacement = await connect();
			await expect.poll(() => replacement.view.ready).toBe(true);
			expect(replacement.view.id).not.toBe(first.view.id);
			const change = await api(`/api/agents/${project.id}/tools`, {
				method: "PATCH",
				body: JSON.stringify({ terminal: false }),
			});
			expect(change.status).toBe(200);
			await expect.poll(() => replacement.view.revoked, { timeout: 1800 }).toBe(true);
			await expect.poll(() => shells.list()).toEqual([]);
		} finally {
			for (const ws of peers) ws.terminate();
			const remaining = await server.runtime.remoteWorkspace(project, chat.id);
			if (remaining)
				await remoteChatTerminals(server.db, chat.id, remaining.env)
					.close("build")
					.catch(() => {});
			await server.runtime.deleteChannel(chat.id);
		}
	},
	30000,
);

it.skipIf(process.platform === "win32")(
	"disconnects a paired viewer without ending the host's personal SSH shell",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		vi.stubEnv("TOME_A2A_TOKEN", crypto.randomUUID());
		onTestFinished(() => {
			vi.restoreAllMocks();
			vi.unstubAllEnvs();
		});
		const { server, dataDir, api, pairPhone } = await startServer(true);
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: dataDir }));
		const launch = vi.spyOn(SshMachine.prototype, "prepareTerminal").mockResolvedValue({
			argv: ["/bin/sh", "-i"],
			environment: { HOME: dataDir },
			signal: undefined,
			close: async () => {},
		});
		const project = await server.db.createProject({ name: "Studio", projectMachine: "studio" });
		const { origin, listener, cookie } = await pairPhone();
		const sockets = new Set<WebSocket>();
		const connect = async (phone: boolean) => {
			const path = `/ws/computers/${project.id}/terminal?stream=bytes`;
			const ws = phone
				? new WebSocket(listener.replace("http:", "ws:") + path, { headers: { origin, cookie } })
				: new WebSocket(server.url.replace("http:", "ws:") + path, [`tome-token.${server.token}`]);
			sockets.add(ws);
			const replies: string[] = [];
			ws.on("message", (data, binary) =>
				replies.push(binary ? data.toString() : readSchema(TerminalUpdateSchema, JSON.parse(data.toString())).type),
			);
			await once(ws, "open", { signal: AbortSignal.timeout(5000) });
			await expect.poll(() => replies).toContain("ready");
			return { ws, replies };
		};
		const deny = { all: false, adminsOnly: false };
		const configure = async (revision: number, terminal: typeof deny) => {
			const access = { read: deny, write: deny, upload: deny, terminal };
			const response = await api("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({ machine: "studio", agents: [], access, revision }),
			});
			expect(response.status).toBe(200);
		};
		try {
			await configure(0, { all: true, adminsOnly: false });
			const host = await connect(false);
			const phone = await connect(true);
			const lostPhone = once(phone.ws, "close");
			await configure(1, { all: true, adminsOnly: true });
			await expect.poll(() => phone.replies).toContain("revoked");
			expect((await lostPhone)[0]).toBe(1008);
			await expect(connect(true)).rejects.toThrow(/403/);
			host.ws.send(JSON.stringify({ type: "input", data: "echo HOST_$$\r" }));
			await expect.poll(() => host.replies.join("")).toMatch(/HOST_\d+/);
			expect(launch).toHaveBeenCalledOnce();
			const lostHost = once(host.ws, "close");
			await configure(2, deny);
			await expect.poll(() => host.replies).toContain("revoked");
			expect((await lostHost)[0]).toBe(1008);
			await expect(connect(false)).rejects.toThrow(/403/);
			expect(launch).toHaveBeenCalledOnce();
		} finally {
			for (const ws of sockets) ws.terminate();
		}
	},
);

it.skipIf(process.platform === "win32")(
	"reports lost sessions and detaches one viewer on input or transport failure",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		vi.stubEnv("TOME_REMOTE_TMUX", undefined);
		const peers = new Set<WebSocket>();
		onTestFinished(() => {
			for (const ws of peers) ws.terminate();
			vi.restoreAllMocks();
			vi.unstubAllEnvs();
		});
		const { server, dataDir, api } = await startServer();
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: dataDir }));
		const { db, runtime } = server;
		const tools = { remote_command: true, terminal: true };
		await db.changeTools("agent-tome", tools);
		const { id } = await db.createProject({ name: "Studio", projectMachine: "studio" });
		await db.changeTools(id, tools);
		const chat = await runtime.createChannel({ agentId: id });
		const query = `agentId=${id}&channelId=${chat.id}`;
		const terminals = `/api/terminals?${query}`;
		const agent = expectPresent(await db.getAgent(id, chat.id));
		const connect = (name = "build") => {
			const url = `${server.url.replace("http:", "ws:")}/ws/computers/${id}/terminal?${query}&session=${name}&stream=bytes`;
			const ws = new WebSocket(url, [`tome-token.${server.token}`]);
			peers.add(ws);
			const updates: string[] = [];
			ws.on("message", (raw) => updates.push(readSchema(TerminalUpdateSchema, JSON.parse(raw.toString())).type));
			return { ws, updates, closed: once(ws, "close", { signal: AbortSignal.timeout(5000) }) };
		};
		const backend = vi.spyOn(TerminalSessions.prototype, "backend").mockResolvedValue("worker");
		const open = vi.spyOn(TerminalSessions.prototype, "connect").mockRejectedValue(new Error("machine disconnected"));
		const close = vi.spyOn(TerminalSessions.prototype, "close").mockRejectedValue(new Error("machine disconnected"));
		const list = vi.spyOn(TerminalSessions.prototype, "list").mockResolvedValue([]);
		const stream = async () => {
			const output = new PassThrough();
			const detach = vi.fn(() => {
				output.end();
			});
			const resize = vi.fn();
			const write = vi.fn().mockRejectedValue(new Error("offline"));
			open.mockResolvedValueOnce({
				instance: "a".repeat(32),
				offset: 0,
				end: 0,
				skipped: 0,
				columns: 80,
				rows: 24,
				output,
				write,
				resize,
				detach,
			});
			const viewer = connect();
			await expect.poll(() => viewer.updates).toEqual(["scrollback", "ready"]);
			return { ...viewer, detach, resize, write };
		};
		expect((await api("/api/terminals?agentId=agent-tome")).data).toEqual([]);
		expect(await runtime.availableTools(agent, false)).toContain("terminal");
		const access = { all: true, adminsOnly: false };
		const grant = async (revision: number, agents: string[], terminal: boolean) => {
			const change = await api("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({
					revision,
					agents,
					machine: "studio",
					access: { read: access, upload: access, write: access, terminal: { ...access, all: terminal } },
				}),
			});
			expect(change.status).toBe(200);
		};
		await grant(0, [], true);
		expect((await api(terminals)).data).toEqual([]);
		await grant(1, [id], false);
		expect(await runtime.availableTools(agent, false)).not.toContain("terminal");
		await grant(2, [id], true);
		const lost = connect();
		expect((await lost.closed)[0]).toBe(1011);
		expect(lost.updates).toEqual([]);
		const view = await stream();
		view.ws.send(JSON.stringify({ type: "resize", cols: 800, rows: 400 }));
		await expect.poll(() => view.resize.mock.calls).toEqual([[400, 200]]);
		view.ws.send(JSON.stringify({ type: "input", data: "echo" }));
		expect((await view.closed)[0]).toBe(1011);
		expect(view.write).toHaveBeenCalledOnce();
		const invalid = await stream();
		invalid.ws.send("{");
		expect((await invalid.closed)[0]).toBe(1007);
		expect(invalid.write).not.toHaveBeenCalled();
		await expect.poll(() => invalid.detach.mock.calls.length).toBeGreaterThan(0);
		expect(view.detach).toHaveBeenCalledOnce();
		vi.stubEnv("TOME_REMOTE_TMUX", "1");
		backend.mockResolvedValueOnce("tmux");
		const ended = connect();
		expect((await ended.closed)[0]).toBe(1000);
		expect(ended.updates).toEqual(["ended"]);
		expect(list).toHaveBeenCalledOnce();
		vi.spyOn(server.computer, "attachTerminalSocket").mockImplementationOnce(() => {
			throw new Error("closed");
		});
		expect((await connect("").closed)[0]).toBe(1011);
		const last = await stream();
		expect(await runtime.deleteChannel(chat.id)).toBe(true);
		expect((await last.closed)[0]).toBe(1008);
		expect(last.updates.at(-1)).toBe("revoked");
		await expect.poll(() => close.mock.calls).toContainEqual(["build", "a".repeat(32)]);
		expect((await api(terminals)).data).toEqual([]);
	},
);
