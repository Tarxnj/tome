import { AssistantEntry, CompactionEntry, conversationId, UserEntry } from "@tome/agent";
import { fauxAssistantMessage } from "@tome/ai";
import { describe, it, expect } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("helper recovery after a summary", () => {
	const { start, stop } = useChatHost();
	it.each(["stop", "aborted", "error"] as const)(
		"retains the helper's %s outcome when a summary lands last",
		async (stopReason) => {
			const { live } = await start();
			const agentId = "agent-tome";
			const parent = await live.runtime.createChannel({ agentId });
			const child = await live.runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: parent.id });
			const { id } = await live.db.createSubagent({
				parentChannelId: parent.id,
				childChannelId: child.id,
				parentAgentId: agentId,
				targetAgentId: agentId,
				kind: "subagent",
				role: "Reader",
				task: "Count",
				readOnly: true,
			});
			await live.runtime.store.appendEntries(conversationId(child.runtimeConversationId), [
				{ kind: UserEntry.kind, model: [{ role: "user", content: "Count", timestamp: 1 }] },
				{
					kind: AssistantEntry.kind,
					model: [
						fauxAssistantMessage("Five.", {
							stopReason,
							...(stopReason === "error" && { errorMessage: "Failed count." }),
						}),
					],
				},
				{ kind: CompactionEntry.kind, model: [{ role: "user", content: "Private summary.", timestamp: 3 }] },
			]);
			await stop();
			const { live: reopened } = await start();
			const outcome =
				stopReason === "stop"
					? { status: "completed", summary: "Five." }
					: stopReason === "aborted"
						? { status: "cancelled", summary: null }
						: { status: "failed", error: "Failed count.", summary: null };
			await expect.poll(async () => (await reopened.db.getSubagent(id))?.finishedAt).toBeTruthy();
			expect(await reopened.db.getSubagent(id)).toMatchObject(outcome);
		},
	);
});
