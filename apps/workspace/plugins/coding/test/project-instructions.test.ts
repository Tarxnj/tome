import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";

describe("project instructions", () => {
	const { start, currentCapabilities, directory } = useChatHost();
	it("uses only the selected workspace's instructions when read is permitted", async () => {
		const host = await start();
		const { db, runtime } = host.live;
		const agentId = "agent-tome";
		const root = expectPresent(await db.getAgent(agentId)).workspaceDir;
		const chat = await runtime.createChannel({ agentId });
		const guidance = "Keep retries at zero when explicitly set.";
		writeFileSync(join(root, "AGENTS.md"), guidance);
		const prompt = async () => (await currentCapabilities(host, chat.id)).prompt;
		expect(await prompt()).toContain(guidance);
		const strict = await runtime.createChannel({ agentId, approvalMode: "ask_always" });
		expect((await currentCapabilities(host, strict.id)).prompt).not.toContain(guidance);
		writeFileSync(join(root, "AGENTS.override.md"), "Prefer the local test runner.");
		const overridden = await prompt();
		expect(overridden).toContain("Prefer the local test runner.");
		expect(overridden).not.toContain(guidance);
		await db.approvals.createRule({ agentId, toolName: "read", scopePattern: "*", decision: "deny" });
		expect(await prompt()).not.toContain("Prefer the local test runner.");
	});
	it("combines only opted-in parent projects above the workspace, with fresh read checks at each level", async () => {
		const host = await start({ phone: { origin: "https://owner.example.test", port: 0, sharing: true } });
		const { db, runtime } = host.live;
		const top = await db.createProject({ name: "Group" });
		const parent = await db.createProject({
			name: "App",
			workspaceDir: join(top.workspaceDir, "app"),
			defaults: { parentId: top.id, model: false, instructions: false },
		});
		const project = await db.createProject({
			name: "Module",
			instructions: "Use the module task runner.",
			workspaceDir: join(parent.workspaceDir, "lib"),
			defaults: { parentId: parent.id, model: false, instructions: false },
		});
		const chat = await runtime.createChannel({ agentId: project.id });
		writeFileSync(join(top.workspaceDir, "AGENTS.md"), "Prefer group defaults.");
		writeFileSync(join(parent.workspaceDir, "AGENTS.md"), "Use the application runner.");
		writeFileSync(join(project.workspaceDir, "AGENTS.md"), "For this module use the test script.");
		await db.updateAgent("agent-tome", { instructions: "Use local scripts where possible." });
		const prompt = async () => (await currentCapabilities(host, chat.id)).prompt;
		expect(await prompt()).not.toContain("Use the application runner.");
		const change = (instructionFiles: string) =>
			host.call(`/api/agents/${project.id}`, {
				method: "PATCH",
				body: JSON.stringify({ instructionFiles }),
			});
		expect((await change("parents")).status).toBe(200);
		const text = await prompt();
		expect(text).toMatch(/Use local scripts where possible\.[\s\S]*Use the module task runner\./);
		expect(text).toMatch(
			/Prefer group defaults\.[\s\S]*Use the application runner\.[\s\S]*For this module use the test script\./,
		);
		expect((await change("anywhere")).status).toBe(400);
		const shared = await runtime.createChannel({ agentId: project.id });
		const granted = await host.call(`/api/channels/${shared.id}/sharing`, {
			method: "POST",
			body: JSON.stringify({ role: "viewer", name: "Reader" }),
		});
		expect(granted.ok).toBe(true);
		expect((await currentCapabilities(host, shared.id)).prompt).not.toContain("Use the application runner.");
		await db.approvals.createRule({ agentId: parent.id, toolName: "read", scopePattern: "*", decision: "deny" });
		expect(await prompt()).not.toContain("Use the application runner.");
		await db.updateAgent(top.id, { instructionFiles: "off" });
		expect(await prompt()).not.toContain("Prefer group defaults.");
		await db.updateAgent("agent-tome", { instructionFiles: "off" });
		expect(await prompt()).not.toContain("For this module use the test script.");
	});
	it("never follows a parent into another folder tree", async () => {
		const host = await start();
		const { db, runtime } = host.live;
		const parent = await db.createProject({ name: "Sibling" });
		writeFileSync(join(parent.workspaceDir, "AGENTS.md"), "Keep private");
		const child = await db.createProject({
			name: "Second",
			defaults: { parentId: parent.id, model: false, instructions: true },
		});
		for (const id of ["agent-tome", parent.id, child.id]) {
			const change = await host.call(`/api/agents/${id}`, {
				method: "PATCH",
				body: JSON.stringify({ instructionFiles: "parents" }),
			});
			expect(change.status).toBe(400);
		}
		await db.updateAgent(child.id, { instructionFiles: "parents" });
		const chat = await runtime.createChannel({ agentId: child.id });
		expect((await currentCapabilities(host, chat.id)).prompt).not.toContain("Keep private");
	});
	it("can limit automatic file guidance without preventing requested reads", async () => {
		const host = await start();
		const { db, runtime } = host.live;
		const agent = expectPresent(await db.getAgent("agent-tome"));
		const root = agent.workspaceDir;
		mkdirSync(join(root, "src"));
		writeFileSync(join(root, "AGENTS.md"), "ROOT MODE");
		writeFileSync(join(root, "src", "AGENTS.md"), "NESTED MODE");
		writeFileSync(join(root, "src", "note.txt"), "Requested work");
		await db.updateAgent(agent.id, { instructionFiles: "root" });
		const chat = await runtime.createChannel({ agentId: agent.id });
		expect((await currentCapabilities(host, chat.id)).prompt).toContain("ROOT MODE");
		const result = await toolTurn(host, chat.id, "read", { path: "src/note.txt" });
		expect(result.text).toContain("Requested work");
		expect(result.text).not.toContain("NESTED MODE");
		await db.updateAgent(agent.id, { instructionFiles: "off" });
		expect((await currentCapabilities(host, chat.id)).prompt).not.toContain("ROOT MODE");
	});
	it("skips linked and oversized guidance and respects disabled file access", async () => {
		const host = await start();
		const { db, runtime } = host.live;
		const agentId = "agent-tome";
		const root = expectPresent(await db.getAgent(agentId)).workspaceDir;
		const chat = await runtime.createChannel({ agentId });
		const prompt = async () => (await currentCapabilities(host, chat.id)).prompt;
		const file = join(root, "AGENTS.md");
		const secret = "Private project guidance";
		writeFileSync(join(directory(), "outside.md"), secret);
		symlinkSync(join(directory(), "outside.md"), file);
		expect(await prompt()).not.toContain(secret);
		rmSync(file);
		writeFileSync(file, secret + ".".repeat(8192));
		expect(await prompt()).not.toContain(secret);
		writeFileSync(file, secret);
		await db.updateAgent(agentId, { enabledTools: ["bash"] });
		expect(await prompt()).not.toContain(secret);
	});
	it("keeps complete quoted guidance closest to the selected file when earlier folders would overflow", async () => {
		const host = await start();
		const { runtime, db } = host.live;
		const agent = expectPresent(await db.getAgent("agent-tome"));
		const chat = await runtime.createChannel({ agentId: agent.id });
		const parent = join(agent.workspaceDir, "src");
		const nested = join(parent, "engine");
		mkdirSync(nested, { recursive: true });
		writeFileSync(join(parent, "AGENTS.md"), "P".repeat(8192));
		writeFileSync(join(nested, "AGENTS.md"), "N".repeat(8192));
		writeFileSync(join(nested, "notes.txt"), "Check the current configuration.");
		const answer = await toolTurn(host, chat.id, "read", { path: "src/engine/notes.txt" });
		expect(answer.isError).toBe(false);
		expect(answer.text).toContain(join("src", "engine", "AGENTS.md"));
		expect(answer.text).toContain(JSON.stringify("N".repeat(8192)));
		expect(answer.text).not.toContain("P".repeat(40));
	});
});
