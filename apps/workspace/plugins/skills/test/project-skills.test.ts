import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentSystemPrompt } from "@tome/ai";
import { it, expect, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("reviews local project instructions by content and never follows replaced skill files", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-project-skills-"));
	const host = await createTomeServer({ dataDir: dir, port: 0, webDistDir: null });
	try {
		const agent = "agent-tome";
		const fake = fauxProvider({ provider: "project-skills" });
		host.auth.models.setProvider(fake.provider);
		await host.db.updateSettings({
			defaultProvider: "project-skills",
			defaultModel: fake.getModel().id,
			onboardingCompleted: true,
		});
		const idle = (id: string) =>
			vi.waitFor(async () => expect(await host.runtime.isChannelRunning(id)).toBe(false), { timeout: 8000 });
		const project = expectPresent(await host.db.getAgent(agent));
		await host.db.updateAgent(agent, { enabledTools: project.enabledTools.filter((n) => n !== "codemode") });
		const base = join(project.workspaceDir, ".agents", "skills");
		const folder = join(base, "receipts");
		const file = join(folder, "SKILL.md");
		await mkdir(folder, { recursive: true });
		const source = "---\nname: receipts\ndescription: Check reimbursements\n---\nVerify the vendor on line one.";
		await writeFile(file, source);
		for (const [slug, header] of [
			["manual", "disable-model-invocation: true"],
			["wrong", "name: other"],
		] as const) {
			await mkdir(join(base, slug));
			await writeFile(join(base, slug, "SKILL.md"), `---\n${header}\ndescription: Should stay hidden\n---\nprivate`);
		}
		const api = (body?: unknown) =>
			fetch(`${host.url}/api/skills/project/${agent}`, {
				headers: { "x-tome-token": host.token },
				method: body ? "PUT" : "GET",
				body: JSON.stringify(body),
			});
		const listed = await api();
		expect(listed.status).toBe(200);
		const [skill, ...others] = await listed.json();
		expect(others).toEqual([]);
		expect(skill).toMatchObject({ slug: "receipts", summary: "Check reimbursements", enabled: false });
		const choose = { slug: "receipts", revision: skill.revision, enabled: true };
		expect((await api({ ...choose, slug: "../../no" })).status).toBe(400);
		const chat = await host.runtime.createChannel({ agentId: agent, approvalMode: "auto_approve" });
		let prompt = "",
			result = "";
		const inspect = async (label: string) => {
			fake.setResponses([
				(ctx) => {
					prompt = getCurrentSystemPrompt(ctx.messages);
					return fauxAssistantMessage("Checked.");
				},
			]);
			await host.runtime.sendMessage(chat.id, { content: label });
			await idle(chat.id);
		};
		await inspect("Before");
		expect(prompt).not.toContain(skill.summary);
		expect((await api(choose)).ok).toBe(true);
		expect((await (await api()).json())[0].enabled).toBe(true);
		fake.setResponses([
			(ctx) => {
				prompt = getCurrentSystemPrompt(ctx.messages);
				return fauxAssistantMessage([fauxToolCall("load_skill", { slug: skill.slug }, { id: "read-one" })], {
					stopReason: "toolUse",
				});
			},
			(ctx) => {
				result = JSON.stringify(ctx.messages.filter((m) => m.role === "toolResult"));
				return fauxAssistantMessage("Checked.");
			},
		]);
		await host.runtime.sendMessage(chat.id, { content: "Apply it." });
		await idle(chat.id);
		expect(prompt).toContain(skill.summary);
		expect(prompt).not.toContain("Verify the vendor");
		expect(result).toContain("Verify the vendor");
		await writeFile(file, `${source} Extra line`);
		expect((await api(choose)).status).toBe(409);
		await inspect("After change");
		expect(prompt).not.toContain(skill.summary);
		await writeFile(file, source);
		expect((await api({ ...choose, enabled: false })).ok).toBe(true);
		await inspect("Off");
		expect(prompt).not.toContain(skill.summary);
		if (process.platform !== "win32") {
			const outside = join(dir, "separate");
			await writeFile(outside, source);
			await rm(file);
			await symlink(outside, file);
			expect(await (await api()).json()).toEqual([]);
		}
	} finally {
		await host.close();
		await rm(dir, { recursive: true, force: true });
	}
});
