import { mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { join, sep } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";
import { projectCommands } from "../server/project-commands.js";
import { projectSkills } from "../server/project-skills.js";
import { FileError, NodeExecutionEnv } from "@tome/environments";
import type { Agent, ProjectSkill, Skill } from "@tome/shared";
import { afterEach, expect, it, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer, waitFor, scriptCall } from "../../../test/host/fixtures/test-server.js";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

async function setup() {
	vi.stubEnv("TOME_MACHINES", "studio,desk");
	const { api, server, dataDir, faux } = await startServer();
	const cwd = join(dataDir, "remote workspace") + sep;
	const folder = join(cwd, ".agents", "skills", "receipts");
	const template = join(cwd, ".tome", "prompts", "budget.md");
	mkdirSync(folder, { recursive: true });
	mkdirSync(join(cwd, ".tome", "prompts"), { recursive: true });
	const source = "---\nname: receipts\ndescription: Read expense claims\n---\nVerify the totals.";
	const file = join(folder, "SKILL.md");
	writeFileSync(file, source);
	writeFileSync(template, "Review the budget for {{1}}");
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd, desk: cwd }));
	const targets = server.db.ssh.targets();
	const local = (name: string, cwd: string) => Object.assign(new NodeExecutionEnv({ cwd }), { id: `ssh:${name}` });
	const studio = local("studio", expectPresent(server.db.ssh.root("studio")));
	for (const [name, machine] of targets)
		vi.spyOn(machine, "environment").mockImplementation((folder) =>
			name === "studio" && folder === studio.cwd ? studio : local(name, folder),
		);
	vi.spyOn(server.db.ssh, "targets").mockReturnValue(targets);
	await server.db.changeTools("agent-tome", { remote_command: true, load_skill: true });
	const make = async (machine: string) => {
		const { data: agent, status } = await api<Agent>("/api/projects", {
			method: "POST",
			body: JSON.stringify({ name: machine, base: "agent-tome", machine }),
		});
		expect(status).toBe(201);
		return agent.id;
	};
	const id = await make("studio");
	const chat = await server.runtime.createChannel({ agentId: id, approvalMode: "auto_approve" });
	const list = (id: string) => api<ProjectSkill[]>(`/api/skills/project/${id}`);
	const templates = (id: string) => api<Skill[]>(`/api/skills/templates/${id}`);
	const set = (id: string, revision: string, enabled = true) =>
		api(`/api/skills/project/${id}`, {
			method: "PUT",
			body: JSON.stringify({ slug: "receipts", revision, enabled }),
		});
	const wait = () => waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	return { api, server, id, cwd, file, template, source, chat, make, faux, list, templates, set, wait, studio };
}

it("binds approved file instructions and templates to the selected machine, root and current content", async () => {
	const { id, file, source, template, chat, make, server, faux, list, templates, set, wait } = await setup();
	const desk = await make("desk");
	const skill = expectPresent((await list(id)).data[0]);
	expect(skill).toMatchObject({ slug: "receipts", enabled: false });
	expect((await set(desk, skill.revision)).status).toBe(409);
	expect((await set(id, skill.revision)).status).toBe(200);
	expect((await list(id)).data[0]?.enabled).toBe(true);
	const revision = expectPresent((await templates(id)).data[0]?.template?.revision);
	expect((await templates(desk)).data[0]?.template?.revision).not.toBe(revision);
	const ask = () =>
		server.runtime.sendMessage(chat.id, { content: "travel", skillSlug: "budget", templateRevision: revision });
	let prompt = "",
		response = "";
	faux.setResponses([
		(ctx) => {
			prompt = JSON.stringify(ctx.messages);
			return fauxAssistantMessage([scriptCall("load_skill", { slug: "receipts" }, "check")], {
				stopReason: "toolUse",
			});
		},
		(ctx) => {
			response = JSON.stringify(ctx.messages.filter((m) => m.role === "toolResult"));
			return fauxAssistantMessage("Done");
		},
	]);
	await ask();
	await wait();
	expect(prompt).toContain("Review the budget for travel");
	expect(prompt).toContain("Read expense claims");
	expect(prompt).not.toContain("Verify the totals");
	expect(response).toContain("Verify the totals");
	writeFileSync(template, "New {{1}}");
	await expect(ask()).rejects.toThrow(/changed/);
	writeFileSync(file, `${source} changed`);
	expect((await set(id, skill.revision)).status).toBe(409);
	expect((await list(id)).data[0]?.enabled).toBe(false);
	expect((await set(id, skill.revision, false)).status).toBe(200);
});

it("rechecks the machine for listings and file reads when the project moves", async () => {
	const {
		server: { db },
		id,
		studio,
		list,
		set,
		chat,
		cwd,
	} = await setup();
	const skill = expectPresent((await list(id)).data[0]);
	expect((await set(id, skill.revision)).status).toBe(200);
	const agent = expectPresent(await db.getAgent(id, chat.id));
	const stale = await projectSkills(
		db,
		{ agentId: id, channelId: chat.id, machine: "desk", startedBy: "user", depth: 0, readOnly: false },
		[{ name: "read" }],
		"receipts",
		studio,
	);
	expect(stale).toEqual([]);
	const commands = expectPresent(await projectCommands(db, agent, "skills", chat.id, studio));
	expect(await commands.list()).toEqual(["receipts"]);
	const moved = () => vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: join(cwd, "new") }));
	const ls = studio.listDir.bind(studio);
	const open = studio.openBinaryReader.bind(studio);
	const reads = vi.spyOn(studio, "openBinaryReader");
	const listing = vi.spyOn(studio, "listDir").mockImplementationOnce(async (...args) => {
		const result = await ls(...args);
		moved();
		return result;
	});
	expect(await commands.list()).toEqual([]);
	expect(await commands.read("receipts")).toBeUndefined();
	expect(reads).not.toHaveBeenCalled();
	expect(await commands.list()).toEqual([]);
	expect(listing).toHaveBeenCalledOnce();
	vi.stubEnv("TOME_MACHINE_ROOTS", JSON.stringify({ studio: cwd }));
	reads.mockImplementationOnce(async (...args) => {
		const response = await open(...args);
		moved();
		return response;
	});
	expect(await commands.read("receipts")).toBeUndefined();
	expect(reads).toHaveBeenCalledOnce();
});

it("distinguishes a missing command directory from a failed remote listing", async () => {
	const { id, studio, list, templates } = await setup();
	vi.spyOn(studio, "fileInfo").mockResolvedValueOnce({
		ok: false,
		error: new FileError("not_found", "Folder missing"),
	});
	expect((await list(id)).data).toEqual([]);
	vi.spyOn(studio, "listDir").mockResolvedValueOnce({ ok: false, error: new FileError("unknown", "Listing failed") });
	expect((await templates(id)).status).toBe(503);
});

it("respects saved remote read rules before discovering a command or reading its contents", async () => {
	const { server, id, studio, list, templates } = await setup();
	const open = vi.spyOn(studio, "openBinaryReader");
	await server.db.approvals.createRule({
		agentId: id,
		toolName: "read",
		decision: "deny",
		scopePattern: "remote:studio:read:*",
	});
	expect((await list(id)).data).toEqual([]);
	expect((await templates(id)).data).toEqual([]);
	expect(open).not.toHaveBeenCalled();
});

it("checks machine read and work grants, links and workspace policies before showing remote instructions", async () => {
	const { id, api, server, cwd, list, templates, set } = await setup();
	if (process.platform !== "win32") {
		symlinkSync(join(cwd, ".agents", "skills", "receipts"), join(cwd, ".agents", "skills", "other"));
		symlinkSync(join(cwd, ".tome", "prompts", "budget.md"), join(cwd, ".tome", "prompts", "copy.md"));
	}
	expect((await list(id)).data).toHaveLength(1);
	expect((await templates(id)).data).toHaveLength(1);
	await server.db.updateAgent(id, { toolPolicy: "ask_always" });
	expect((await list(id)).data).toEqual([]);
	await server.db.updateAgent(id, { toolPolicy: "auto_approve" });
	const off = { all: false, adminsOnly: false };
	const change = (revision: number, agents: string[], read: boolean) =>
		api("/api/machines/work", {
			method: "PUT",
			body: JSON.stringify({
				machine: "studio",
				revision,
				agents,
				access: { read: { ...off, all: read }, upload: off, write: off, terminal: off },
			}),
		});
	expect((await change(0, [id], false)).status).toBe(200);
	expect((await list(id)).status).toBe(403);
	expect((await templates(id)).status).toBe(403);
	expect((await change(1, [], true)).status).toBe(200);
	expect((await list(id)).data).toEqual([]);
	expect((await templates(id)).data).toEqual([]);
	expect((await set(id, "a".repeat(64))).status).toBe(409);
});
