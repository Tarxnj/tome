import { configureAgent, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall, getCurrentTools } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("subagent context", () => {
	const { start } = useChatHost();

	for (const context of [undefined, "fresh", "recent", "fork"] as const) {
		it(`starts with ${context ?? "default"} context after a manual compaction`, async () => {
			const { live, faux } = await start();
			const { runtime } = live;
			const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
			await configureAgent(runtime.store, conversationId(chat.runtimeConversationId), {
				compaction: { keepRecentTokens: 1, backgroundTokens: 0 },
			});
			const send = async (content: string) => {
				await runtime.sendMessage(chat.id, { content });
				await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
			};
			const task = "Count the sections in the draft.";
			const current = "Parent request bracket 8841";
			const summary = "Handover bracket 4273";
			const earlier = "Old private draft bracket 6938";
			let child = "";
			let childTools: string[] = [];
			faux.setResponses([
				fauxAssistantMessage([fauxThinking("Private note 2329"), fauxText("Revised first draft.")]),
				fauxAssistantMessage("Completed the revision."),
				fauxAssistantMessage(summary),
				fauxAssistantMessage(
					[
						fauxToolCall(
							"spawn_subagent",
							{ task, role: "Reviewer", tools: [], ...(context && { context }) },
							{ id: "assign-one" },
						),
					],
					{ stopReason: "toolUse" },
				),
				(request) => {
					child = JSON.stringify(request.messages.filter((message) => message.role !== "system"));
					childTools = getCurrentTools(request.messages).map((tool) => tool.name);
					return fauxAssistantMessage("Three sections.");
				},
				fauxAssistantMessage("The review is ready."),
			]);
			await send(earlier);
			await send("Revise the first draft.");
			expect(await runtime.compactChannel(chat.id)).toMatchObject({ status: "compacted" });
			await send(current);
			expect(child).toContain(task);
			expect(childTools).toEqual([]);
			expect(child.includes(current)).toBe(context === "recent");
			expect(child.includes(summary)).toBe(context === "fork");
			expect(child).not.toContain(earlier);
			expect(child).not.toContain("assign-one");
			expect(child).not.toContain("Private note 2329");
		});
	}
});
