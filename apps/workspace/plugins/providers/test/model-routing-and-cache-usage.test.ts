import { assertPresent } from "../../../../../test/expect-present.ts";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("model routing and cache usage", () => {
	const { start } = useChatHost();
	it("applies a trusted host route for one request and keeps the saved chat model", async () => {
		const { live, faux } = await start({
			extensions: [
				{
					name: "route",
					hooks: {
						selectModel({ messages }) {
							if (messages.findLast((m) => m.role === "user")?.content === "Special")
								return { provider: "alternate", modelId: "fast" };
							return undefined;
						},
					},
				},
			],
		});
		const other = fauxProvider({ provider: "alternate", api: "alternate", models: [{ id: "fast", name: "Fast" }] });
		live.auth.models.setProvider(other.provider);
		other.setResponses([fauxAssistantMessage("Routed")]);
		faux.setResponses([fauxAssistantMessage("Ordinary")]);
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		for (const [content, reply] of [
			["Special", "Routed"],
			["Normal", "Ordinary"],
		] as const) {
			await live.runtime.sendMessage(chat.id, { content });
			await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), {
				timeout: 6000,
			});
			const detail = await live.runtime.getChannelDetail(chat.id);
			expect(detail?.messages.at(-1)?.content).toBe(reply);
			expect(detail?.channel).toMatchObject({ modelProvider: "chat-fixture", modelId: "studio" });
		}
	});
	it("preserves cache reads and writes for each response and the whole conversation on restart", async () => {
		const { live, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		faux.setResponses([fauxAssistantMessage("First"), fauxAssistantMessage("Second")]);
		for (const content of ["Hello", "What can you do?"]) {
			await live.runtime.sendMessage(chat.id, { content });
			await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), {
				timeout: 6000,
			});
		}
		await live.close();
		const restarted = await start();
		const detail = await restarted.live.runtime.getChannelDetail(chat.id);
		assertPresent(detail);
		const [first, second] = detail.messages.flatMap((message) => message.usage ?? []);
		assertPresent(first);
		expect(first.cacheWrite).toBeGreaterThan(0);
		expect(first.cacheRead).toBe(0);
		assertPresent(second);
		expect(second.cacheRead).toBeGreaterThan(0);
		const usage = detail.usage;
		expect(usage.cacheReadTokens).toBe(second.cacheRead);
		expect(usage.cacheWriteTokens).toBe(first.cacheWrite + second.cacheWrite);
		expect(usage.totalTokens).toBe(
			usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
		);
	});
});
