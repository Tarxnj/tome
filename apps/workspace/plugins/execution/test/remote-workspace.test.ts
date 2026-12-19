import { assertPresent, expectPresent } from "../../../../../test/expect-present.ts";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { conversationId } from "@tome/agent";
import { existsSync, readFileSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { NodeExecutionEnv } from "@tome/environments";
import { SshMachine } from "@tome/environments/node";
import type { Agent, WorkspaceFileEntry, WorkspaceFilePreview } from "@tome/shared";
import { afterEach, expect, it, vi } from "vitest";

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
			(await server.db.listApprovals({ channelId: chat.id }))[0] ??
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
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
		class AssignedDirectory extends NodeExecutionEnv {
			override readonly id = "ssh:studio";
		}
		vi.spyOn(SshMachine.prototype, "environment").mockImplementation(
			(folder) => new AssignedDirectory({ cwd: folder }),
		);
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
		let context = "";
		const call = (name: string, args: Parameters<typeof fauxToolCall>[1], id = name) =>
			fauxAssistantMessage([scriptCall(name, args, id)]);
		faux.setResponses([
			(ctx) => {
				context = JSON.stringify(ctx.messages);
				return call("grep", { pattern: "Only on studio" });
			},
			call("find", { query: "note*" }),
			call("remote_command", { machine: "studio", command: "cat notes.txt" }),
			call("remote_command", { machine: "spare", command: "pwd" }, "other"),
			fauxAssistantMessage("Finished the assignment."),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Check notes." });
		await waitFor(async () =>
			(await server.runtime.getChannelDetail(chat.id))?.messages.find(
				(m) => m.content === "Finished the assignment.",
			),
		);
		expect(context).toContain("Use project rule R712");
		const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
			(m) => m.toolCalls ?? [],
		);
		for (const id of ["grep", "find"]) expect(calls.find((c) => c.id === id)?.result).toContain("notes.txt");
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
		vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
		class AssignedDirectory extends NodeExecutionEnv {
			override readonly id = "ssh:studio";
		}
		vi.spyOn(SshMachine.prototype, "environment").mockImplementation(
			(folder) => new AssignedDirectory({ cwd: folder }),
		);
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
			(await server.db.listApprovals({ status: "pending" })).find((a) => a.toolCallId === "make-report"),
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
	const p = await child(base);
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
