import { assertPresent, expectPresent } from "../../../../../test/expect-present.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("edit history and exit status", () => {
	const { start } = useChatHost();
	it("attaches file changes to successful writes and retains the original patch after restart", async () => {
		const { live, faux } = await start();
		const agentId = "agent-tome";
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const write = (content: string, id: string) =>
			fauxAssistantMessage([fauxToolCall("write", { path: "note.txt", content }, { id })]);
		faux.setResponses([
			write("first\n", "a"),
			write("second\n", "b"),
			write("second\n", "c"),
			fauxAssistantMessage("Saved."),
		]);
		await live.runtime.sendMessage(chat.id, { content: "Update my note." });
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 8000 });
		await live.close();
		const restarted = await start();
		const detail = await restarted.live.runtime.getChannelDetail(chat.id);
		const calls = expectPresent(detail).messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls[0]?.details?.patch).toContain("+first\n");
		expect(calls[1]?.details?.patch).toContain("-first\n+second\n");
		expect(calls[2]?.details?.patch).toBeUndefined();
	});
	it("restores the file behind long script writes and edits after restart", async () => {
		const { live, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const code = `const text = "long line ".repeat(60);
			await tools.write({content: text, path: "draft.txt"});
			await tools.edit({edits: [{oldText: text, newText: "Done"}], path: "draft.txt"});`;
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("codemode", { code }, { id: "draft" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Saved."),
		]);
		await live.runtime.sendMessage(chat.id, { content: "Revise the draft." });
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 8000 });
		await live.close();
		const restarted = await start();
		const detail = await restarted.live.runtime.getChannelDetail(chat.id);
		const calls = expectPresent(detail)
			.messages.flatMap((m) => m.toolCalls ?? [])
			.filter((c) => c.parentCallId === "draft");
		expect(calls.map((c) => c.name)).toEqual(["write", "edit"]);
		for (const call of calls) {
			expect(call.status).toBe("done");
			expect(call.argumentPreview).toHaveLength(200);
			expect(call.subject).toEqual({ path: "draft.txt" });
			expect(call.arguments).toEqual({ path: "draft.txt" });
			expect(call.details?.patch).toContain("draft.txt");
		}
	});
	it("does not reveal the previous file when the conversation can write but cannot read", async () => {
		const { live, faux } = await start();
		const agentId = "agent-tome";
		const chat = await live.runtime.createChannel({ agentId, allowedTools: ["write"], approvalMode: "auto_approve" });
		const path = "restricted.txt";
		const file = join(expectPresent(await live.db.getAgent(agentId)).workspaceDir, path);
		writeFileSync(file, "Original private draft");
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path, content: "New draft" }, { id: "replace" })]),
			fauxAssistantMessage("Saved."),
		]);
		await live.runtime.sendMessage(chat.id, { content: "Replace this note." });
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		expect(readFileSync(file, "utf8")).toBe("New draft");
		const detail = expectPresent(await live.runtime.getChannelDetail(chat.id));
		expect(JSON.stringify(detail.messages)).not.toContain("Original private draft");
		expect(detail.agent.enabledTools).toEqual(["write"]);
	});
	it("keeps restricted, binary and large contents out of overwrite results", async () => {
		const { live, faux } = await start();
		const agentId = "agent-tome";
		const root = expectPresent(await live.db.getAgent(agentId)).workspaceDir;
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		for (const [id, content] of [
			["binary", "secret\0"],
			["large", "secret".repeat(70000)],
			["disabled", "secret\n"],
			["restricted", "secret\n"],
		] as const) {
			const path = `${id}.txt`;
			writeFileSync(join(root, path), content);
			if (id === "restricted") {
				await live.db.updateAgent(agentId, { enabledTools: ["write", "read"] });
				await live.db.approvals.createRule({ agentId, toolName: "read", scopePattern: "*", decision: "deny" });
			}
			if (id === "disabled") await live.db.updateAgent(agentId, { enabledTools: ["write"] });
			faux.setResponses([
				fauxAssistantMessage([fauxToolCall("write", { path, content: "replacement" }, { id })]),
				fauxAssistantMessage("Saved."),
			]);
			await live.runtime.sendMessage(chat.id, { content: "Replace my note." });
			await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), {
				timeout: 8000,
			});
			expect(readFileSync(join(root, path), "utf8")).toBe("replacement");
		}
		const detail = await live.runtime.getChannelDetail(chat.id);
		expect(JSON.stringify(expectPresent(detail).messages)).not.toContain("secret");
	});
	it("keeps each command exit code across a restart even when the assistant reports success", async () => {
		const { live, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const command = (id: string, command: string) =>
			fauxAssistantMessage([fauxToolCall("bash", { command }, { id })], { stopReason: "toolUse" });
		faux.setResponses([
			command("fail", "exit 7"),
			command("success", "echo done"),
			fauxAssistantMessage("All checks passed."),
		]);
		await live.runtime.sendMessage(chat.id, { content: "Run both commands." });
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 8000 });
		await live.close();
		const restarted = await start();
		const detail = await restarted.live.runtime.getChannelDetail(chat.id);
		assertPresent(detail);
		const calls = detail.messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls.map((tc) => [tc.status, tc.details?.exitCode])).toEqual([
			["error", 7],
			["done", 0],
		]);
		expect(detail.messages.at(-1)?.content).toBe("All checks passed.");
	});
});
