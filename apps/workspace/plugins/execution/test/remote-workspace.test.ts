import { sha256Hex } from "../../../src/security.js";
import { readWorkspaceText } from "../../coding/server/read-text.js";
import { carryReport } from "../../subagents/server/handoff.js";
import { assertPresent, expectPresent } from "../../../../../test/expect-present.ts";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { conversationId } from "@tome/agent";
import { existsSync, readFileSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, win32 } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { NodeExecutionEnv } from "@tome/environments";
import { SshMachine } from "@tome/environments/node";
import type { Agent, WorkspaceFileEntry, WorkspaceFilePreview } from "@tome/shared";
import { afterEach, expect, it, vi } from "vitest";
import { remoteFolder } from "../server/ssh-connections.js";
import { remotePath } from "../server/remote-workspace.js";

class AssignedDirectory extends NodeExecutionEnv {
	override id = "ssh:studio";
}
function mockStudio(cwd: string) {
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
	vi.spyOn(SshMachine.prototype, "environment").mockImplementation((folder) => new AssignedDirectory({ cwd: folder }));
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

it.skipIf(process.platform === "win32" || spawnSync("tmux", ["-V"]).status !== 0)(
	"requires both grants and an opted-in SSH folder for a chat-scoped remote terminal",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		const { server, api, dataDir, faux } = await startServer();
		const cwd = join(dataDir, "remote sessions");
		mkdirSync(cwd);
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
		const remote = new AssignedDirectory({ cwd });
		const execute = vi.spyOn(remote, "exec");
		vi.spyOn(SshMachine.prototype, "environment").mockReturnValue(remote);
		const { data: project } = await api<Agent>("/api/projects", {
			method: "POST",
			body: JSON.stringify({ name: "Remote shell", base: "agent-tome", machine: "studio" }),
		});
		const selected = { ...project, enabledTools: ["remote_command", "terminal"] };
		vi.stubEnv("TOME_REMOTE_TMUX", "0");
		expect(await server.runtime.availableTools(selected, false)).not.toContain("terminal");
		vi.stubEnv("TOME_REMOTE_TMUX", "1");
		expect(await server.runtime.availableTools({ ...project, enabledTools: ["terminal"] }, false)).not.toContain(
			"terminal",
		);
		expect(await server.runtime.availableTools(selected, true)).not.toContain("terminal");
		expect(await server.runtime.availableTools(selected, false)).toContain("terminal");
		expect(project.enabledTools).not.toContain("terminal");
		await server.db.changeTools(project.id, { terminal: true });
		await server.db.changeTools("agent-tome", { remote_command: false, terminal: true });
		const openChat = () => server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
		const first = await openChat();
		const other = await openChat();
		const granted = async () =>
			server.runtime.availableTools(expectPresent(await server.db.getAgent(project.id, first.id)), false);
		expect(await granted()).not.toContain("terminal");
		await server.db.changeTools("agent-tome", { remote_command: true });
		expect(await granted()).toContain("terminal");
		const limited = await server.runtime.createChannel({
			agentId: project.id,
			approvalMode: "auto_approve",
			allowedTools: ["codemode", "terminal"],
		});
		const use = async (id: string, action: string, args: Record<string, string> = {}) => {
			faux.setResponses([
				fauxAssistantMessage([scriptCall("terminal", { action, ...args }, action)]),
				fauxAssistantMessage("Finished"),
			]);
			await server.runtime.sendMessage(id, { content: "Check this remote terminal." });
			await waitFor(async () => !(await server.runtime.isChannelRunning(id)) || undefined);
			const detail = await server.runtime.getChannelDetail(id);
			return detail?.messages.flatMap((m) => m.toolCalls ?? []).find((call) => call.id === action)?.result;
		};
		try {
			expect(await use(limited.id, "list")).toMatch(/remote command access/i);
			remote.id = "ssh:other";
			expect(await use((await openChat()).id, "list")).toMatch(/selected remote workspace is unavailable/i);
			remote.id = "ssh:studio";
			const names = () => api(`/api/terminals?agentId=${project.id}&channelId=${first.id}`);
			vi.stubEnv("TOME_REMOTE_TMUX", undefined);
			expect(await use((await openChat()).id, "open")).toMatch(/cannot keep a terminal/i);
			expect((await names()).data).toEqual([]);
			expect(execute).not.toHaveBeenCalled();
			vi.stubEnv("TOME_REMOTE_TMUX", "1");
			const opened = await use(first.id, "open", { command: "printf 'SSH_%s\\n' here; pwd", pattern: "SSH_here" });
			expect(opened).toContain("SSH_here");
			expect((await names()).data).toEqual(["main"]);
			expect(await use(first.id, "list")).toContain("main");
			expect(await use(other.id, "list")).toMatch(/no running/i);
			expect(
				execute.mock.calls.some(([argv]) => Array.isArray(argv) && argv[0] === "tmux" && argv.includes(cwd)),
			).toBe(true);
			expect(await server.runtime.deleteChannel(first.id)).toBe(true);
			expect(execute.mock.calls.some(([argv]) => Array.isArray(argv) && argv.includes("kill-session"))).toBe(true);
		} finally {
			const creation = execute.mock.calls
				.map(([argv]) => argv)
				.find((argv) => Array.isArray(argv) && argv.includes("new-session"));
			if (
				Array.isArray(creation) &&
				creation[0] === "tmux" &&
				creation[1] === "-L" &&
				/^tome-[0-9a-f]{32}$/.test(creation[2])
			) {
				spawnSync("tmux", ["-L", creation[2], "kill-server"]);
			}
		}
	},
);

it("returns portable paths for a Windows workspace regardless of the server platform", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: "C:\\work\\project\\" }));
	const { server, api, dataDir, faux } = await startServer();
	const local = new NodeExecutionEnv({ cwd: dataDir });
	mkdirSync(join(dataDir, "src"));
	writeFileSync(join(dataDir, "src", "app.txt"), "Windows workspace");
	const remote = new AssignedDirectory({ cwd: remoteFolder("C:\\work\\project\\") });
	expect.soft(remote.cwd).toBe("C:/work/project");
	expect.soft(remoteFolder("C:\\")).toBe("C:/");
	const mapped = (path: string) => win32.relative(remote.cwd, path).replaceAll("\\", "/");
	vi.spyOn(remote, "fileInfo").mockImplementation((p, c) => local.fileInfo(mapped(p), c));
	vi.spyOn(remote, "listDir").mockImplementation((p, c) => local.listDir(mapped(p), c));
	vi.spyOn(remote, "openBinaryReader").mockImplementation((p, o, c) => local.openBinaryReader(mapped(p), o, c));
	vi.spyOn(SshMachine.prototype, "environment").mockReturnValue(remote);
	await server.db.changeTools("agent-tome", { remote_command: true });
	const { data: project } = await api<Agent>("/api/projects", {
		method: "POST",
		body: JSON.stringify({ name: "Windows project", base: "agent-tome", machine: "studio" }),
	});
	const chat = await server.runtime.createChannel({ agentId: project.id });
	const request = (op: "files" | "file", path: string) =>
		api(`/api/computers/${project.id}/${op}?${new URLSearchParams({ channelId: chat.id, path })}`);
	const list = await request("files", "src");
	expect.soft(list.data).toMatchObject({ path: "src", entries: [{ name: "app.txt", path: "src/app.txt" }] });
	const preview = await request("file", "src/app.txt");
	expect.soft(preview.data).toMatchObject({ path: "src/app.txt", name: "app.txt", content: "Windows workspace" });
	for (const path of ["C:/other/file.txt", "D:/file.txt", "src/file.txt:alias", "src./file.txt"])
		expect((await request("file", path)).status).toBe(400);

	mkdirSync(join(dataDir, ".agents", "skills", "weekly"), { recursive: true });
	writeFileSync(
		join(dataDir, ".agents", "skills", "weekly", "SKILL.md"),
		"---\r\nname: weekly\r\ndescription: Weekly summary\r\n---\r\nReview tasks.",
	);
	expect((await api(`/api/skills/project/${project.id}`)).data).toMatchObject([
		{ slug: "weekly", instructions: "Review tasks." },
	]);
	writeFileSync(join(dataDir, "src", "AGENTS.md"), "Nested project rule");
	let context = "";
	faux.setResponses([
		(ctx) => {
			context = JSON.stringify(ctx.messages);
			return fauxAssistantMessage("Done");
		},
	]);
	await server.runtime.sendMessage(chat.id, { content: "Review @src/app.txt" });
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	expect(context).toContain("Windows workspace");
	expect(context).toContain("Nested project rule");
});

it.skipIf(process.platform === "win32")(
	"refuses a missing workspace or a replacement link before a file operation",
	async () => {
		const { dataDir } = await startServer();
		const root = join(dataDir, "remote");
		const env = new AssignedDirectory({ cwd: root });
		await expect.soft(remotePath(env, "new.txt")).rejects.toThrow();
		symlinkSync(dataDir, root);
		await expect(remotePath(env, "new.txt")).rejects.toThrow(/symbolic link/);
	},
);

it("asks before using a remote machine from an automatic local chat", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	const exec = vi.spyOn(SshMachine.prototype, "exec").mockRejectedValue(new Error("Unexpected remote command"));
	const { server, faux, api } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	await server.db.updateAgent(agent.id, { enabledTools: [...agent.enabledTools, "remote_command"] });
	const chat = await server.runtime.createChannel({ agentId: agent.id });
	faux.setResponses([
		fauxAssistantMessage([scriptCall("remote_command", { machine: "studio", command: "pwd" }, "remote")]),
		fauxAssistantMessage("Done"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Check the directory on studio." });
	const decision = await waitFor(
		async () =>
			(await server.db.approvals.list({ channelId: chat.id }))[0] ??
			((await server.runtime.isChannelRunning(chat.id)) ? undefined : null),
	);
	expect(exec).not.toHaveBeenCalled();
	expect(decision?.reason).toContain("studio");
	const change = await api("/api/machines/work", {
		method: "PUT",
		body: JSON.stringify({ machine: "studio", revision: 0, agents: [] }),
	});
	expect(change.status).toBe(200);
	if (!decision) throw Error("Missing pending decision");
	await server.runtime.decideApproval(decision.id, "allow_once");
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	expect(exec).not.toHaveBeenCalled();
	expect(await server.runtime.availableTools(expectPresent(await server.db.getAgent(agent.id)), false)).not.toContain(
		"remote_command",
	);
});

it.skipIf(process.platform === "win32")(
	"uses the assigned folder for file previews, search and commands without a host fallback",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio,spare");
		const { server, api, dataDir, faux } = await startServer();
		const cwd = join(dataDir, "studio");
		mkdirSync(cwd);
		writeFileSync(join(cwd, "notes.txt"), "Only on studio");
		writeFileSync(join(cwd, "image.bin"), Buffer.from([1, 0, 1]));
		writeFileSync(join(cwd, "large.txt"), "a".repeat(256 * 1024 + 8));
		symlinkSync(dataDir, join(cwd, "link"));
		mockStudio(cwd);
		await server.db.changeTools("agent-tome", { remote_command: true });
		const { data: project } = await api<Agent>("/api/projects", {
			method: "POST",
			body: JSON.stringify({ name: "Remote", base: "agent-tome", machine: "studio" }),
		});
		expect(project.enabledTools).toContain("bash");
		expect(project.enabledTools).not.toContain("send_file");
		const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
		expect((await server.runtime.getChannelDetail(chat.id))?.agent).toMatchObject({
			projectMachine: "studio",
			workspaceDir: cwd,
		});
		const base = `/api/computers/${project.id}/`;
		const preview = (path: string) =>
			api<WorkspaceFilePreview>(`${base}file?channelId=${chat.id}&path=${encodeURIComponent(path)}`);
		const { data } = await api<{ entries: WorkspaceFileEntry[] }>(`${base}files?channelId=${chat.id}`);
		expect(data.entries.map((e) => e.name)).toEqual(["image.bin", "large.txt", "notes.txt"]);
		expect((await preview("notes.txt")).data.content).toBe("Only on studio");
		expect((await preview("image.bin")).data).toMatchObject({ isBinary: true, content: null });
		const large = (await preview("large.txt")).data;
		expect(large.truncated).toBe(true);
		expect(large.content?.length).toBe(256 * 1024);
		const prefix = "a".repeat(256 * 1024 - 1);
		writeFileSync(join(cwd, "large.txt"), `${prefix}é`);
		const clipped = (await preview("large.txt")).data;
		expect(clipped.truncated).toBe(true);
		expect(clipped.content?.length).toBe(prefix.length);
		expect((await preview("link/notes.txt")).status).toBe(400);
		expect((await preview("../notes.txt")).status).toBe(400);
		const transfer = (path: string) =>
			`${base}transfer?machine=ssh:studio&channelId=${chat.id}&path=${encodeURIComponent(path)}`;
		const upload = (path: string, dataBase64 = "AAH+/w==") =>
			api(transfer(path), { method: "POST", body: JSON.stringify({ dataBase64 }) });
		const name = "new ' report; report.bin";
		expect((await api(transfer(name).replace("studio", "spare"))).status).toBe(409);
		vi.stubEnv("TOME_REMOTE_TMUX", "1");
		const target = await server.runtime.remoteWorkspace(project, chat.id);
		const attachment = await target?.attach();
		expect(attachment?.argv.at(-1)).toMatch(
			/exec tmux -L tome-(tome_app_[a-f0-9]{32}) new-session -A -c "\$PWD" -s \1$/,
		);
		const reopened = await (await server.runtime.remoteWorkspace(project, chat.id))?.attach();
		expect(reopened?.argv).toEqual(attachment?.argv);
		await attachment?.close();
		await reopened?.close();
		expect((await upload(name)).status).toBe(201);
		expect((await upload(name, "AQ==")).status).toBe(409);
		expect((await upload("link/test")).status).toBe(400);
		expect((await upload("../test")).status).toBe(400);
		expect((await upload("bad", "invalid encoding")).status).toBe(400);
		const response = await fetch(server.url + transfer(name), { headers: { "x-tome-token": server.token } });
		expect(response.status).toBe(200);
		expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from([0, 1, 254, 255]));
		expect((await api(transfer("link/secret"))).status).toBe(400);
		writeFileSync(join(cwd, "AGENTS.md"), "Use project rule R712");
		const binary = join(cwd, "malformed.txt");
		writeFileSync(binary, Buffer.from([0x80, 0xff]));
		expect((await preview("malformed.txt")).data).toMatchObject({ isBinary: true, content: null });
		const remote = expectPresent((await server.runtime.getChannelDetail(chat.id))?.agent);
		expect(
			await readWorkspaceText(server.db, remote, chat.id, binary, 200, new AssignedDirectory({ cwd })),
		).toBeUndefined();
		mkdirSync(join(cwd, "pages"));

		let context = "";
		const call = (name: string, args: Parameters<typeof fauxToolCall>[1], id = name) =>
			fauxAssistantMessage([scriptCall(name, args, id)]);
		faux.setResponses([
			(ctx) => {
				context = JSON.stringify(ctx.messages);
				return call("grep", { pattern: "Only on studio" });
			},
			call("find", { query: "note*" }),
			call("ls", {}),
			call("bash", { command: "cat notes.txt" }),
			call("remote_command", { machine: "studio", command: "cat notes.txt" }),
			call("remote_command", { machine: "spare", command: "pwd" }, "other"),
			fauxAssistantMessage("Finished the assignment."),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Check @notes.txt#L1" });
		await waitFor(async () =>
			(await server.runtime.getChannelDetail(chat.id))?.messages.find(
				(m) => m.content === "Finished the assignment.",
			),
		);
		expect(context).toContain("Use project rule R712");
		expect(context).toContain("Only on studio");
		const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
			(m) => m.toolCalls ?? [],
		);
		expect(calls.find((c) => c.id === "ls")?.result).toContain("pages/");
		for (const id of ["grep", "find", "ls"]) expect(calls.find((c) => c.id === id)?.result).toContain("notes.txt");
		expect(calls.find((c) => c.id === "bash")?.result).toContain("Only on studio");
		expect(calls.find((c) => c.id === "remote_command")?.result).toContain("Only on studio");
		expect(calls.find((c) => c.id === "other")?.isError).toBe(true);
		const setWork = (agents: string[], revision: number, machine = "studio") =>
			api("/api/machines/work", { method: "PUT", body: JSON.stringify({ machine, agents, revision }) });
		expect((await setWork([], 0, "missing")).status).toBe(404);
		expect((await setWork(["agent-tome"], 0)).status).toBe(200);
		expect((await setWork([project.id], 0)).status).toBe(409);
		expect((await api("/api/machines")).data).toMatchObject({
			work: { studio: { revision: 1, agents: ["agent-tome"] } },
		});
		await expect(server.runtime.sendMessage(chat.id, { content: "No more commands." })).rejects.toThrow(
			/access to studio/,
		);
		expect((await preview("notes.txt")).status).toBe(200);
		expect((await server.runtime.remoteWorkspace(project, chat.id))?.env.cwd).toBe(cwd);
		expect((await setWork([project.id], 1)).status).toBe(200);
		expect(await server.runtime.availableTools(project, false)).toContain("remote_command");
	},
);

it.skipIf(process.platform === "win32")(
	"finishes the current action before moving a named helper and a selected report",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		const { server, dataDir, faux } = await startServer();
		const parent = expectPresent(await server.db.getAgent("agent-tome"));
		await server.db.updateAgent(parent.id, { enabledTools: [...parent.enabledTools, "remote_command"] });
		const cwd = join(dataDir, "studio");
		mkdirSync(cwd);
		mockStudio(cwd);
		await server.db.updateSettings({ askFirst: true });
		const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const call = (tool: string, args: Parameters<typeof fauxToolCall>[1], id: string) =>
			fauxAssistantMessage([
				tool === "message_subagent" ? scriptCall(tool, args, id) : fauxToolCall(tool, args, { id }),
			]);
		const respond = (ctx: { messages: readonly { role: string; content?: unknown }[] }) => {
			const text = JSON.stringify(ctx.messages.filter((m) => m.role === "user"));
			const results = ctx.messages.filter((m) => m.role === "toolResult");
			if (text.includes("prepare report"))
				return results.length
					? fauxAssistantMessage("Report written")
					: call("write", { path: "report.txt", content: "approved report" }, "make-report");
			if (!results.length)
				return call(
					"spawn_subagent",
					{ name: "writer", role: "writer", task: "prepare report", wait: false },
					"make-writer",
				);
			if (results.length === 1)
				return call(
					"message_subagent",
					{ action: "configure", name: "writer", machine: "studio", wait: true, carryFile: "report.txt" },
					"move",
				);
			return fauxAssistantMessage("Finished");
		};
		faux.setResponses(Array(10).fill(respond));
		await server.runtime.sendMessage(chat.id, { content: "delegate" });
		const approval = await waitFor(async () =>
			(await server.db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === "make-report"),
		);
		const parentRun = await server.runtime.store.getActiveRun(conversationId(chat.runtimeConversationId));
		await waitFor(
			async () =>
				(await server.db.sqlite.get(
					"SELECT 1 FROM tome_engine_waiters w JOIN tome_engine_runs r ON r.run_id = w.waiter_run_id WHERE r.parent_run_id = ?",
					expectPresent(parentRun).runId,
				)) || undefined,
			3000,
		);
		expect(existsSync(join(cwd, "report.txt"))).toBe(false);
		await server.runtime.decideApproval(approval.id, "allow_once");
		await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
		const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
			(m) => m.toolCalls ?? [],
		);
		expect(calls.find((c) => c.id === "move")?.result).toContain("Updated helper");
		expect(readFileSync(join(cwd, "report.txt"), "utf8")).toBe("approved report");
		const [run] = await server.db.listSubagents(chat.id);
		assertPresent(run);
		expect((await server.runtime.getChannelDetail(run.childChannelId))?.agent).toMatchObject({
			projectMachine: "studio",
			workspaceDir: cwd,
		});
		const agent = await server.db.getAgent("agent-tome");
		assertPresent(agent);
		expect((await server.runtime.remoteWorkspace(agent, run.childChannelId))?.env.cwd).toBe(cwd);
		const copy = await server.runtime.forkChannel(run.childChannelId);
		expect((await server.runtime.getChannelDetail(copy.id))?.agent).toMatchObject({
			projectMachine: "studio",
			workspaceDir: cwd,
		});
		expect((await server.runtime.remoteWorkspace(agent, copy.id))?.env.cwd).toBe(cwd);
		expect((await server.runtime.getChannelDetail(chat.id))?.agent.workspaceDir).toBe(parent.workspaceDir);
	},
);

it("inherits opted-in machine access across linked projects and retains a blocked branch", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	const { server, api } = await startServer();
	const base = "agent-tome";
	const child = (parentId: string) =>
		server.db.createProject({
			name: `Child of ${parentId}`,
			projectMachine: "studio",
			defaults: { parentId, model: false, instructions: false },
		});
	const created = await child(base);
	const p = { ...created, id: "studio.app" };
	await server.db.sqlite.run("UPDATE tome_app_agents SET id=? WHERE id=?", p.id, created.id);
	const update = (revision: number, projects?: Record<string, string>, agents: string[] | "all" = [base]) =>
		api("/api/machines/work", {
			method: "PUT",
			body: JSON.stringify({ machine: "studio", agents, projects, revision }),
		});
	expect((await update(0)).status).toBe(200);
	await expect(server.runtime.availableTools(p, false)).rejects.toThrow(/access to studio/);
	expect((await update(1, { [base]: "allow" })).status).toBe(200);
	const nested = await child(p.id);
	await expect(server.runtime.availableTools(nested, false)).resolves.toBeDefined();
	expect((await update(2, { [base]: "allow", [p.id]: "block", [nested.id]: "allow" }, "all")).status).toBe(200);
	await expect(server.runtime.availableTools(p, false)).rejects.toThrow(/access to studio/);
	await expect(server.runtime.availableTools(nested, false)).rejects.toThrow(/access to studio/);
	expect((await update(3, { [base]: "missing" })).status).toBe(400);
	expect((await update(3, { [base]: "allow" })).status).toBe(200);
	await server.db.sqlite.run(
		"UPDATE tome_app_agents SET defaults_json=json_set(defaults_json,'$.parentId',?) WHERE id=?",
		nested.id,
		p.id,
	);
	await expect(server.runtime.availableTools(nested, false)).rejects.toThrow(/access to studio/);
});

it("checks and runs browser tools in the owner's local folder for an SSH project", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	const { server, faux } = await startServer();
	const remote = "/srv/studio";
	mockStudio(remote);
	await server.db.changeTools("agent-tome", { remote_command: true, computer_read: true });
	const project = await server.db.createProject({
		name: "Studio",
		projectMachine: "studio",
		enabledTools: ["computer_navigate", "computer_read", "remote_command"],
	});
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const navigate = vi
		.spyOn(server.computer, "navigate")
		.mockResolvedValue({ url: "https://1.1.1.1/example", title: "Draft" });
	const status = vi.spyOn(server.computer, "getStatus");
	const read = vi
		.spyOn(server.computer, "readPage")
		.mockResolvedValue({ url: "https://example.org/", title: "Review", text: "Local browser" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("computer_navigate", { url: "https://1.1.1.1/example" }, { id: "visit" })]),
		fauxAssistantMessage([fauxToolCall("computer_read", {}, { id: "read-tab" })]),
		fauxAssistantMessage("Read the tab."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Summarize the page." });
	await waitFor(async () =>
		(await server.runtime.getChannelDetail(chat.id))?.messages.find((m) => m.content === "Read the tab."),
	);
	expect(navigate).toHaveBeenCalledWith(
		project.id,
		project.workspaceDir,
		"https://1.1.1.1/example",
		expect.objectContaining({ channelId: chat.id }),
	);
	expect(read).toHaveBeenCalledWith(project.id, project.workspaceDir, expect.objectContaining({ channelId: chat.id }));
	expect(status).toHaveBeenCalledWith(project.id, project.workspaceDir);
	expect(status).not.toHaveBeenCalledWith(project.id, remote);
	expect(server.computer.getStatus(project.id, project.workspaceDir).workspaceDir).toBe(project.workspaceDir);
});

it.skipIf(process.platform === "win32")(
	"checks both sets of file grants and the exact path before a report leaves the machine",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		const { server, dataDir, faux } = await startServer();
		const { db, runtime } = server;
		const agentId = "agent-tome";
		const destination = join(dataDir, "reports");
		mkdirSync(destination);
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: destination }));
		const connection = vi.spyOn(SshMachine.prototype, "environment").mockImplementation(() => {
			throw new Error("Unexpected file transfer");
		});
		const original = expectPresent(await db.getAgent(agentId));
		const enabledTools = [...original.enabledTools, "remote_command"];
		await db.updateAgent(agentId, { enabledTools });
		await db.updateSettings({ askFirst: false });
		const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const source = expectPresent(await db.getAgent(agentId));
		const carry = (path: string, machine = "studio") => carryReport(db, source, parent.id, machine, path);
		await expect(carry("report.txt", "missing")).rejects.toThrow("different configured machine");
		for (const path of [".config", "work/../private", "/outside", "C:\\private"])
			await expect(carry(path)).rejects.toThrow("relative, non-hidden");
		await db.approvals.createRule({ agentId, toolName: "write", scopePattern: "denied.txt", decision: "deny" });
		await expect(carry("denied.txt")).rejects.toThrow("restricted");
		const move = (id: string) =>
			fauxAssistantMessage([
				scriptCall(
					"message_subagent",
					{ action: "configure", name: "reader", machine: "studio", carryFile: "notes.txt" },
					id,
				),
			]);
		faux.setResponses([
			fauxAssistantMessage([
				fauxToolCall(
					"spawn_subagent",
					{ role: "Read", task: "Review", name: "reader", tools: ["read"] },
					{ id: "review" },
				),
			]),
			fauxAssistantMessage("Read."),
			move("child"),
			fauxAssistantMessage("Checked."),
			move("parent"),
			fauxAssistantMessage("Checked again."),
		]);
		await runtime.sendMessage(parent.id, { content: "Review." });
		await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
		await db.updateAgent(agentId, { enabledTools: enabledTools.filter((t) => t !== "write") });
		await runtime.sendMessage(parent.id, { content: "Try again." });
		await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
		const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls.find((t) => t.id === "child")?.result).toContain("helper must have read and write");
		expect(calls.find((t) => t.id === "parent")?.result).toContain("report requires read and write");
		expect(connection).not.toHaveBeenCalled();
	},
);

it("reports an empty remote result after one authorized command", async () => {
	vi.stubEnv("TOME_MACHINES", "studio");
	const exec = vi.spyOn(SshMachine.prototype, "exec").mockResolvedValue({ stdout: "", stderr: "" });
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agent = expectPresent(await db.getAgent("agent-tome"));
	await db.updateAgent(agent.id, { enabledTools: [...agent.enabledTools, "remote_command"] });
	const chat = await runtime.createChannel({ agentId: agent.id });
	faux.setResponses([
		fauxAssistantMessage([scriptCall("remote_command", { machine: "studio", command: "true" }, "empty")]),
		fauxAssistantMessage("Done"),
	]);
	await runtime.sendMessage(chat.id, { content: "Run true on studio." });
	const approval = await waitFor(async () => (await db.approvals.list({ channelId: chat.id }))[0]);
	expect(exec).not.toHaveBeenCalled();
	await runtime.decideApproval(approval.id, "allow_once");
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	expect(exec).toHaveBeenCalledOnce();
	const messages = expectPresent(await runtime.getChannelDetail(chat.id)).messages;
	expect(messages.flatMap((m) => m.toolCalls ?? []).find((call) => call.id === "empty")?.result).toContain(
		"(no output)",
	);
});

it.skipIf(process.platform === "win32")(
	"keeps a remote delegation refusal saved before workspace IDs were resolved",
	async () => {
		vi.stubEnv("TOME_MACHINES", "studio");
		const { server, dataDir, faux } = await startServer();
		const { db, runtime } = server;
		const remote = join(dataDir, "studio");
		mkdirSync(remote);
		mockStudio(remote);
		await db.changeTools("agent-tome", { remote_command: true });
		const project = await db.createProject({
			name: "Studio",
			projectMachine: "studio",
			enabledTools: ["delegate_to_agent", "remote_command"],
		});
		await db.createProject({ name: "Editor" });
		const args = { agent: "Editor", task: "Read the draft" };
		const digest = sha256Hex(JSON.stringify(["studio", remote, args]));
		await db.approvals.createRule({
			agentId: project.id,
			toolName: "delegate_to_agent",
			scopePattern: `remote:studio:delegate_to_agent:sha256:${digest}`,
			decision: "deny",
		});
		const chat = await runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("delegate_to_agent", args, { id: "editor" })]),
			fauxAssistantMessage("Checked."),
			fauxAssistantMessage("Finished."),
		]);
		await runtime.sendMessage(chat.id, { content: "Ask the editor." });
		await waitFor(
			async () => !(await runtime.isChannelRunning(chat.id)) || (await db.approvals.list({ channelId: chat.id }))[0],
		);
		expect(await db.listAuditEvents({ agentId: project.id })).toContainEqual(
			expect.objectContaining({
				toolName: "delegate_to_agent",
				outcome: "refused",
				decision: expect.stringContaining("standing rule"),
			}),
		);
		expect(await db.listSubagents(chat.id)).toEqual([]);
	},
);

it.each(["deny", "ask", "allow"] as const)(
	"retains restrictions from a remote browser %s rule saved without a site",
	async (decision) => {
		vi.stubEnv("TOME_MACHINES", "studio");
		const { server, faux } = await startServer();
		const { db, runtime, computer } = server;
		const remote = "/srv/studio";
		mockStudio(remote);
		await db.changeTools("agent-tome", { remote_command: true, computer_type: true });
		const project = await db.createProject({
			name: "Studio",
			projectMachine: "studio",
			enabledTools: ["computer_type", "remote_command"],
		});
		const status = computer.getStatus(project.id, project.workspaceDir);
		vi.spyOn(computer, "getStatus").mockReturnValue({ ...status, currentUrl: "https://draft.test/" });
		const type = vi.spyOn(computer, "typeText").mockResolvedValue("Typed");
		const args = { text: "Draft" };
		const scopePattern = `remote:studio:computer_type:sha256:${sha256Hex(JSON.stringify(["studio", remote, args]))}`;
		await db.approvals.createRule({ agentId: project.id, toolName: "computer_type", scopePattern, decision });
		const chat = await runtime.createChannel({
			agentId: project.id,
			approvalMode: decision === "allow" ? "ask_always" : "auto_approve",
		});
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("computer_type", args, { id: "type" })]),
			fauxAssistantMessage("Finished."),
		]);
		await runtime.sendMessage(chat.id, { content: "Enter my draft." });
		await waitFor(
			async () => !(await runtime.isChannelRunning(chat.id)) || (await db.approvals.list({ channelId: chat.id }))[0],
		);
		expect(type).not.toHaveBeenCalled();
		if (decision === "deny") {
			expect(await db.listAuditEvents({ agentId: project.id })).toContainEqual(
				expect.objectContaining({
					toolName: "computer_type",
					outcome: "refused",
					decision: expect.stringContaining("standing rule"),
				}),
			);
		} else {
			const pending = expectPresent((await db.approvals.list({ channelId: chat.id }))[0]);
			expect(pending.scope).not.toBe(scopePattern);
			await runtime.decideApproval(pending.id, "deny");
		}
	},
);
