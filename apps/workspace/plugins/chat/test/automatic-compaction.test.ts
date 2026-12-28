import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("automatic compaction", () => {
	const { start } = useChatHost();
	it("automatically compacts a long conversation and keeps the original transcript after restart", async () => {
		const { live } = await start();
		const model = fauxProvider({
			provider: "local-small-window",
			models: [{ id: "small", name: "Small", contextWindow: 24_576 }],
		});
		live.auth.models.setProvider(model.provider);
		const chat = await live.runtime.createChannel({
			agentId: "agent-tome",
			provider: "local-small-window",
			modelId: "small",
		});
		const finish = Promise.withResolvers<void>();
		model.setResponses([
			fauxAssistantMessage("First reply."),
			async () => {
				await finish.promise;
				return fauxAssistantMessage("## Goal\nKeep the report private.");
			},
			fauxAssistantMessage("I reviewed your report."),
		]);
		const send = async (content: string) => {
			await live.runtime.sendMessage(chat.id, { content });
			await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), {
				timeout: 6000,
			});
		};
		await send("Keep the report private.");
		await live.runtime.sendMessage(chat.id, { content: `Review the report.\n${"report entry\n".repeat(6300)}` });
		try {
			await vi.waitFor(
				async () => {
					expect((await live.runtime.getChannelDetail(chat.id))?.compaction?.mode).toBe("blocking");
				},
				{ timeout: 4000 },
			);
			const progress = await live.runtime.getChannelDetail(chat.id);
			const runId = progress?.compaction?.runId;
			if (!runId) throw new Error("Missing automatic compaction");
			expect(progress?.streaming.runId).not.toBe(runId);
			await expect(live.runtime.cancelCompaction(chat.id, runId)).rejects.toThrow(/no longer running/);
			await expect(live.runtime.compactChannel(chat.id)).rejects.toThrow(/already being compacted/);
		} finally {
			finish.resolve();
		}
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 6000 });
		const detail = await live.runtime.getChannelDetail(chat.id);
		expect(detail?.compaction).toBeUndefined();
		expect(detail?.messages.filter((message) => message.isCompaction)).toHaveLength(1);
		expect(detail?.messages.at(-1)?.content).toBe("I reviewed your report.");
		await live.close();
		const restarted = await start();
		const messages = (await restarted.live.runtime.getChannelDetail(chat.id))?.messages;
		expect(messages).toContainEqual(expect.objectContaining({ content: "Keep the report private.", role: "user" }));
		expect(messages).toContainEqual(expect.objectContaining({ isCompaction: true }));
	});
});
