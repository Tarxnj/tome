import { expectPresent } from "../../../../../test/expect-present.ts";
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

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
});
