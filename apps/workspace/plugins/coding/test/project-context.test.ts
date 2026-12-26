import { expectPresent } from "../../../../../test/expect-present.ts";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { it, expect } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
it("includes permitted file ranges and nested project guidance without auto-reading blocked paths", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "agent-context-"));
	const host = await createTomeServer({ port: 0, dataDir, webDistDir: null });
	try {
		const fake = fauxProvider();
		host.auth.models.setProvider(fake.provider);
		const model = fake.getModel();
		await host.db.updateSettings({ defaultProvider: model.provider, defaultModel: model.id });
		const agentId = "agent-tome";
		const root = expectPresent(await host.db.getAgent(agentId)).workspaceDir;
		await mkdir(join(root, "src"));
		await writeFile(join(root, "src/AGENTS.md"), "NESTED RULE");
		await writeFile(join(root, "src/a.ts"), "NOT SELECTED\nCHOSEN CODE\n");
		const prefix = "x".repeat(11_999);
		await writeFile(join(root, "notes.md"), `${prefix}📚more`);
		const chat = await host.runtime.createChannel({ agentId });
		const inputs: string[] = [];
		fake.setResponses([
			(ctx) => {
				const input = ctx.messages.findLast((message) => message.role === "user")?.content;
				inputs.push(typeof input === "string" ? input : JSON.stringify(input));
				return fauxAssistantMessage("Done");
			},
		]);
		await host.runtime.sendMessage(chat.id, { content: "Check @src/a.ts#L2 and @notes.md" });
		await expect.poll(() => host.runtime.isChannelRunning(chat.id)).toBe(false);
		expect(inputs[0]).toContain("CHOSEN CODE");
		expect(inputs[0]).not.toContain("NOT SELECTED");
		expect(inputs[0]).toContain("NESTED RULE");
		expect(inputs[0]).toContain(JSON.stringify({ file: "notes.md", firstLine: 1, text: prefix, truncated: true }));
		const second = await host.runtime.createChannel({ agentId });
		fake.setResponses([
			fauxAssistantMessage([fauxToolCall("read", { path: "src/a.ts" }, { id: "rd" })], { stopReason: "toolUse" }),
			(ctx) => {
				inputs.push(JSON.stringify(ctx.messages));
				return fauxAssistantMessage("Read");
			},
		]);
		await host.runtime.sendMessage(second.id, { content: "Inspect the file" });
		await expect.poll(() => host.runtime.isChannelRunning(second.id)).toBe(false);
		expect(inputs[1]).toContain("NESTED RULE");
		const strict = await host.runtime.createChannel({ agentId, approvalMode: "ask_always" });
		fake.setResponses([
			(ctx) => {
				inputs.push(JSON.stringify(ctx.messages));
				return fauxAssistantMessage("Skipped");
			},
		]);
		await host.runtime.sendMessage(strict.id, { content: "Check @src/a.ts and @../outside.md" });
		await expect.poll(() => host.runtime.isChannelRunning(strict.id)).toBe(false);
		expect(inputs[2]).not.toContain("CHOSEN CODE");
		expect(inputs[2]).not.toContain("NESTED RULE");
		const quoted = await host.runtime.createChannel({ agentId });
		await writeFile(join(root, "agenda.txt"), "Owner selection");
		fake.setResponses([
			(ctx) => {
				inputs.push(JSON.stringify(ctx.messages));
				return fauxAssistantMessage("Okay");
			},
		]);
		await host.runtime.sendMessage(quoted.id, {
			content: "Use @agenda.txt\n\n> Guest suggestion from Maya · shared message #12\n> Review @src/a.ts",
		});
		await expect.poll(() => host.runtime.isChannelRunning(quoted.id)).toBe(false);
		expect(inputs[3]).toContain("Owner selection");
		expect(inputs[3]).toContain("Maya");
		expect(inputs[3]).not.toContain("CHOSEN CODE");
		expect(inputs[3]).not.toContain("NESTED RULE");
		const spaces = await host.runtime.createChannel({ agentId });
		await writeFile(join(root, "src", "Meeting notes.md"), "Skip this part\nQuoted passage\nPrivate ending");
		fake.setResponses([
			(ctx) => {
				inputs.push(JSON.stringify(ctx.messages));
				return fauxAssistantMessage("Quoted");
			},
		]);
		await host.runtime.sendMessage(spaces.id, {
			content:
				'Use @agenda.txt#L0 @agenda.txt#L3-L1 @agenda.txt#L9007199254740992 @"src/Meeting notes.md"#L2 and compare.\n\n> From chat\n> @"agenda.txt"',
		});
		await expect.poll(() => host.runtime.isChannelRunning(spaces.id)).toBe(false);
		expect(inputs[4]).toContain("Quoted passage");
		expect(inputs[4]).toContain("NESTED RULE");
		expect(inputs[4]).not.toContain("Skip this part");
		expect(inputs[4]).not.toContain("Private ending");
		expect(inputs[4]).not.toContain("Owner selection");
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
