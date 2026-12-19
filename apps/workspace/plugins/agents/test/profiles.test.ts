import { join } from "node:path";
import { it, expect } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { expectPresent } from "../../../../../test/expect-present.ts";

const { start, stop, currentCapabilities } = useChatHost();
it("starts with one profile and keeps identity, grants and memory separate from project folders", async () => {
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
	const memory = await host.call(`/api/agents/${profile.id}/memory`, {
		method: "PUT",
		body: JSON.stringify({ text: "My private preference", revision: null }),
	});
	expect(memory.status).toBe(200);
	const personal = await runtime.createChannel({ agentId: profile.id });
	const privatePrompt = (await currentCapabilities(host, personal.id)).prompt;
	expect(privatePrompt).toContain("My private preference");
	expect(privatePrompt).toContain("Assess the published evidence.");
	expect(
		(await currentCapabilities(host, (await runtime.createChannel({ agentId: "agent-tome" })).id)).prompt,
	).not.toContain("My private preference");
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
	expect(prompt).not.toContain("My private preference");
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
