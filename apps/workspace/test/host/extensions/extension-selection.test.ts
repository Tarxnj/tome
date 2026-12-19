import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fauxProvider, fauxAssistantMessage, getCurrentTools } from "@tome/ai";
import { it, expect } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("omits disabled built-ins across registry reloads without rewriting agent preferences", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "agent-minimal-"));
	const host = await createTomeServer({
		dataDir,
		port: 0,
		webDistDir: null,
		disabledExtensions: ["browser", "shell", "delegation", "codemode", "skills", "appearance"],
	});
	try {
		const fake = fauxProvider();
		host.auth.models.setProvider(fake.provider);
		await host.db.updateSettings({ defaultProvider: fake.getModel().provider, defaultModel: fake.getModel().id });
		const agentId = "agent-tome";
		const c = await host.runtime.createChannel({ agentId });
		const offered: string[][] = [];
		for (const name of ["first", "second"]) {
			fake.setResponses([
				(ctx) => {
					offered.push(getCurrentTools(ctx.messages).map((t) => t.name));
					return fauxAssistantMessage("OK");
				},
			]);
			await host.runtime.sendMessage(c.id, { content: "I prefer short replies." });
			await expect.poll(() => host.runtime.isChannelRunning(c.id), { timeout: 6000 }).toBe(false);
			host.runtime.reloadExtensions([{ name }]);
		}
		expect(offered).toHaveLength(2);
		for (const tools of offered) {
			expect(tools).toContain("read");
			expect(tools).toContain("web_fetch");
			expect(tools).not.toContain("bash");
			expect(tools).not.toContain("computer_read");
			expect(tools).not.toContain("codemode");
			expect(tools).not.toContain("save_skill");
			expect(tools).not.toContain("propose_appearance");
			expect(tools).not.toContain("spawn_subagent");
		}
		expect((await host.db.getAgent(agentId))?.enabledTools).toContain("bash");
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
