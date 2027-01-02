import { readFile } from "node:fs/promises";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { PROFILE_COLORS, profileColorFor } from "../profile-color.js";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { expectPresent } from "../../../../../test/expect-present.ts";

const { start, stop, currentCapabilities } = useChatHost();
it("rejects mismatched profiles and paused assignments even when the caller omits the profile field", async () => {
	const {
		live: { db, runtime },
		call,
	} = await start();
	const profile = await db.createProfile({ name: "Reader" });
	await expect(runtime.createChannel({ agentId: profile.id, profileId: "agent-tome" })).rejects.toThrow(
		"Choose a valid profile",
	);
	await db.updateAgent(profile.id, { paused: true });
	const project = await db.createProject({ name: "Paused project", projectMachine: "" });
	await db.updateAgent(project.id, { paused: true });
	for (const input of [
		{ profileId: profile.id },
		{ agentId: profile.id },
		{ projectId: project.id },
		{ agentId: project.id },
	]) {
		const response = await call("/api/channels", { method: "POST", body: JSON.stringify(input) });
		expect(response.status).toBe(409);
		expect(await response.text()).toContain("Choose an active profile or project");
	}
	await db.updateAgent(profile.id, { paused: false });
	await expect(runtime.createChannel({ agentId: profile.id })).resolves.toMatchObject({ agentId: profile.id });
});

it("starts with one profile and keeps identity and grants separate from project folders", async () => {
	const host = await start();
	const { db, runtime } = host.live;
	expect((await db.listAgents()).map((a) => a.kind)).toEqual(["profile"]);
	const created = await host.call("/api/agents", {
		method: "POST",
		body: JSON.stringify({
			name: "Researcher",
			instructions: "Use primary sources.",
			enabledTools: ["read", "grep"],
		}),
	});
	expect(created.status).toBe(201);
	const profile = await created.json();
	expect(profile).toMatchObject({ kind: "profile", name: "Researcher", builtIn: false, a2aExposed: false });
	expect(profile.projectMachine).toBeUndefined();
	await db.updateAgent(profile.id, { roleDescription: "Assess the published evidence." });
	const folder = await host.call("/api/projects", {
		method: "POST",
		body: JSON.stringify({
			base: profile.id,
			inherit: true,
			name: "Research notes",
			directory: join(db.workspacesDir, "research"),
		}),
	});
	expect(folder.status).toBe(201);
	const createdProject = await folder.json();
	expect(createdProject).toMatchObject({ ownerProfileId: profile.id, instructions: "" });
	expect(
		(
			await host.call(`/api/agents/${createdProject.id}`, {
				method: "PATCH",
				body: JSON.stringify({ resumeDefaults: "instructions" }),
			})
		).status,
	).toBe(400);
	const inherited = await host.call(`/api/agents/${profile.id}`, { method: "DELETE" });
	expect(inherited.status).toBe(409);
	expect(await inherited.text()).toContain("inherits settings");
	const blocked = await host.call(`/api/agents/${profile.id}`, {
		method: "PATCH",
		body: JSON.stringify({ workspaceDir: db.dataDir }),
	});
	expect(blocked.status).toBe(400);
	expect(await db.getAgent(profile.id)).toMatchObject({ workspaceDir: profile.workspaceDir });
	await expect(runtime.createChannel({ agentId: createdProject.id, profileId: createdProject.id })).rejects.toThrow(
		"Choose a profile and a project",
	);
	const standalone = await db.createProfile({ name: "Temporary" });
	expect((await host.call(`/api/agents/${standalone.id}`, { method: "DELETE" })).status).toBe(200);
	const shared = await runtime.createChannel({ agentId: createdProject.id, profileId: "agent-tome" });
	expect((await currentCapabilities(host, shared.id)).prompt).not.toContain("Use primary sources.");

	const project = await db.createProject({
		name: "Archive",
		projectMachine: "",
		instructions: "Only review final drafts.",
		enabledTools: ["read", "write"],
	});
	const personal = await runtime.createChannel({ agentId: profile.id });
	const privatePrompt = (await currentCapabilities(host, personal.id)).prompt;
	expect(privatePrompt).toContain("Assess the published evidence.");
	expect(
		(await currentCapabilities(host, (await runtime.createChannel({ agentId: "agent-tome" })).id)).prompt,
	).not.toContain("Assess the published evidence.");
	const request = (profileId: string) =>
		host.call("/api/channels", { method: "POST", body: JSON.stringify({ profileId, projectId: project.id }) });
	expect((await request(project.id)).status).toBe(400);
	const response = await request(profile.id);
	expect(response.status).toBe(201);
	const { channel } = await response.json();
	expect(channel).toMatchObject({ profileId: profile.id, projectId: project.id, agentId: project.id });
	const { prompt } = await currentCapabilities(host, channel.id);
	expect(prompt).toContain("You are Researcher");
	expect(prompt).toContain("Use primary sources.");
	expect(prompt).toContain("Only review final drafts.");
	const resolved = expectPresent(await db.getAgent(project.id, channel.id));
	expect(resolved.workspaceDir).toBe(project.workspaceDir);
	expect(resolved.enabledTools).toEqual(["read"]);
	expect((await db.getAgent(project.id))?.enabledTools).toEqual(["read", "write"]);
	const fork = await runtime.forkChannel(channel.id);
	expect(fork.profileId).toBe(profile.id);
	expect((await host.call(`/api/agents/${createdProject.id}`, { method: "DELETE" })).status).toBe(200);
	expect((await host.call(`/api/agents/${profile.id}`, { method: "DELETE" })).status).toBe(409);
	await db.changeTools(profile.id, { read: false });
	expect((await db.getAgent(project.id, channel.id))?.enabledTools).toEqual([]);
	await stop();
	const reopened = await start();
	expect(await reopened.live.db.getChannel(channel.id)).toMatchObject({
		profileId: profile.id,
		projectId: project.id,
	});
	expect((await reopened.live.db.getAgent(project.id, channel.id))?.enabledTools).toEqual([]);
});

it("uses the selected color and gives unnamed profiles a consistent fallback", () => {
	for (const item of PROFILE_COLORS) expect(profileColorFor(item.id)).toEqual(item);
	expect(profileColorFor("")).toEqual(profileColorFor("tome"));
	for (const seed of ["Reviewer", "Research", "筆記", "💡", "constructor"]) {
		const color = profileColorFor(seed);
		expect(PROFILE_COLORS).toContain(color);
		expect(profileColorFor(seed).id).toBe(color.id);
	}
});

it("applies the default folder to built-in chats without moving files or overriding other workspaces", async () => {
	const {
		live: { db, runtime },
		call,
		faux,
	} = await start();
	const builtin = "agent-tome";
	const initial = await db.getSettings();
	const profile = await db.createProfile({ name: "Reader" });
	const project = await db.createProject({ name: "Site", projectMachine: "" });
	const personal = await runtime.createChannel({ agentId: builtin });
	const folder = join(db.workspacesDir, "reports");
	const change = async (defaultWorkspaceDir: string) => {
		const res = await call("/api/settings", { method: "PATCH", body: JSON.stringify({ defaultWorkspaceDir }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ defaultWorkspaceDir });
	};
	await change(folder);
	expect((await db.getAgent(builtin, personal.id))?.workspaceDir).toBe(folder);
	expect((await db.getAgent(profile.id))?.workspaceDir).toBe(profile.workspaceDir);
	expect((await db.getAgent(project.id))?.workspaceDir).toBe(project.workspaceDir);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "new.txt", content: "created here" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Done"),
	]);
	await runtime.sendMessage(personal.id, { content: "Write the note" });
	await vi.waitFor(async () => expect(await readFile(join(folder, "new.txt"), "utf8")).toBe("created here"), {
		timeout: 5000,
	});
	await expect(readFile(join(initial.defaultWorkspaceDir, "new.txt"))).rejects.toMatchObject({ code: "ENOENT" });
	const override = join(db.workspacesDir, "custom");
	await db.updateAgent(builtin, { workspaceDir: override });
	await change(initial.defaultWorkspaceDir);
	expect((await db.getAgent(builtin, personal.id))?.workspaceDir).toBe(override);
});

it.each(["project", "chat"])("detaches surviving helpers and clears approvals on %s deletion", async (kind) => {
	const {
		live: { db, runtime },
		call,
	} = await start();
	const project = await db.createProject({ name: "Retired" });
	const parent = await runtime.createChannel({ agentId: project.id });
	const child = await runtime.createChannel({
		agentId: "agent-tome",
		parentChannelId: parent.id,
		parentAgentId: project.id,
		startedBy: "subagent",
	});
	for (const chat of [parent, child])
		await db.approvals.request({
			agentId: chat.agentId,
			channelId: chat.id,
			runId: chat.id,
			toolCallId: "write",
			toolName: "write",
			args: { path: "draft.txt" },
			argsHash: "fixture",
			scope: "draft.txt",
			reason: "Save draft",
		});
	const url = kind === "project" ? `/api/agents/${project.id}` : `/api/channels/${parent.id}`;
	expect((await call(url, { method: "DELETE" })).status).toBe(200);
	await stop();
	const { live, call: reopened } = await start();
	expect(await live.db.getChannel(parent.id)).toBeUndefined();
	expect.soft(await live.db.getChannel(child.id)).toMatchObject({ parentChannelId: null, parentAgentId: null });
	expect
		.soft(await (await reopened("/api/approvals")).json())
		.toMatchObject([{ channelId: child.id, status: "pending" }]);
});

it("returns the same cleared model settings on edit and after reopening a profile", async () => {
	const { call } = await start();
	const url = "/api/agents/agent-tome";
	const save = async (provider: string, modelId: string) => {
		const response = await call(url, { method: "PATCH", body: JSON.stringify({ provider, modelId }) });
		expect(response.status).toBe(200);
		return response.json();
	};
	expect(await save("sample", "writer")).toMatchObject({ provider: "sample", modelId: "writer" });
	const cleared = await save("", "");
	await stop();
	const { call: reopen } = await start();
	const stored = await (await reopen(url)).json();
	expect(stored).toMatchObject({ provider: null, modelId: null });
	expect(cleared).toEqual(stored);
});
it("retires saved preferences on upgrade without changing the profile or its chats", async () => {
	const first = await start();
	const agentId = "agent-tome";
	const chat = await first.live.runtime.createChannel({ agentId, opening: "Keep this thread" });
	await first.live.db.sqlite.exec(`
		CREATE TABLE IF NOT EXISTS tome_app_agent_memory (agent TEXT PRIMARY KEY, text TEXT NOT NULL, revision TEXT NOT NULL);
		INSERT INTO tome_app_agent_memory VALUES ('agent-tome', 'Use hexadecimal', 'old');
		DROP TABLE tome_app_preferences;
		DELETE FROM tome_app_migrations WHERE id >= 43;
	`);
	await stop();
	const host = await start();
	expect(
		await host.live.db.sqlite.get("SELECT 1 FROM sqlite_schema WHERE name='tome_app_agent_memory'"),
	).toBeUndefined();
	expect(
		await host.live.db.sqlite.get("SELECT id FROM tome_app_migrations WHERE name='interface-preferences'"),
	).toEqual({ id: 44 });
	expect((await host.call("/api/preferences")).status).toBe(200);
	expect(await host.live.db.getAgent(agentId)).toMatchObject({ id: agentId });
	expect(await host.live.runtime.listChannels()).toContainEqual(expect.objectContaining({ id: chat.id }));
	expect((await currentCapabilities(host, chat.id)).prompt).not.toMatch(/Use hexadecimal|\/memory\b/);
	for (const method of ["GET", "PUT"]) {
		expect((await host.call(`/api/agents/${agentId}/memory`, { method })).status).toBe(404);
	}
});
