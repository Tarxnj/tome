import { sha256Hex } from "../../../src/security.js";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { remoteSearch } from "../server/remote-workspace.js";
import { readWorkspaceText } from "../../coding/server/read-text.js";
import { carryReport } from "../../subagents/server/handoff.js";
import { assertPresent, expectPresent } from "../../../../../test/expect-present.ts";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { conversationId } from "@tome/agent";
import { existsSync, readFileSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { FileError, NodeExecutionEnv } from "@tome/environments";
import { SshMachine } from "@tome/environments/node";
import type { Agent, WorkspaceFileEntry, WorkspaceFilePreview } from "@tome/shared";
import { afterEach, expect, it, vi } from "vitest";

class AssignedDirectory extends NodeExecutionEnv {
	override readonly id = "ssh:studio";
}
function mockStudio(cwd: string) {
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
	vi.spyOn(SshMachine.prototype, "environment").mockImplementation((folder) => new AssignedDirectory({ cwd: folder }));
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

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
		expect(target?.attach.at(-1)).toMatch(
			/exec tmux -L tome-(tome_app_[a-f0-9]{32}) new-session -A -c "\$PWD" -s \1$/,
		);
		expect((await server.runtime.remoteWorkspace(project, chat.id))?.attach).toEqual(target?.attach);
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
	"finds files relative to a remote subfolder and reports incomplete searches",
	async () => {
		const { dataDir } = await startServer();
		const root = join(dataDir, "studio");
		const folder = join(root, "pages");
		const file = join(folder, "assets", "Report.TXT");
		mkdirSync(join(folder, "assets"), { recursive: true });
		writeFileSync(file, "first line\nmarker");
		const env = new NodeExecutionEnv({ cwd: root });
		const search = async (path: string, term: string | RegExp) =>
			(await remoteSearch(env, path, 20, term, BACKGROUND_CONTEXT)).output[0]?.text;
		try {
			expect(await search(file, /marker/)).toBe("pages/assets/Report.TXT:2: marker");
			expect(await search(folder, "assets/*.txt")).toBe("pages/assets/Report.TXT");
			expect(await search(folder, "nothing")).toBe("No matches.");
			const read = vi.spyOn(env, "readTextFile");
			const denied = new FileError("permission_denied", "Read denied");
			read.mockResolvedValueOnce({ ok: false, error: denied });
			await expect(search(file, /marker/)).rejects.toBe(denied);
			read.mockResolvedValueOnce({ ok: false, error: denied });
			expect(await search(folder, /marker/)).toContain("Search incomplete");
			const aborted = new FileError("aborted", "Stopped");
			read.mockResolvedValueOnce({ ok: false, error: aborted });
			await expect(search(folder, /marker/)).rejects.toBe(aborted);
			const large = join(folder, "large.log");
			writeFileSync(large, "a".repeat(1024 * 1024 + 1));
			await expect(search(large, /missing/)).rejects.toThrow("1 MiB");
			expect(await search(folder, /marker/)).toMatch(/marker\nSearch incomplete/);
			vi.spyOn(env, "listFiles").mockResolvedValueOnce({ ok: true, value: { entries: [], truncated: true } });
			expect(await search(folder, "*.txt")).toContain("Search incomplete");
		} finally {
			await env.cleanup();
		}
	},
);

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
