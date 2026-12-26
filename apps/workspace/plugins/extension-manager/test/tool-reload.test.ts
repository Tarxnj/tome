import { fauxAssistantMessage, fauxText, fauxToolCall } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("tool reload", () => {
	const { start, currentCapabilities } = useChatHost();
	it("advertises the current coding tools and hot-reloads host extensions between turns", async () => {
		const { defineTool, defineExtension } = await import("@tome/agent");
		const { Type, getCurrentTools, getSystemMessageText } = await import("@tome/ai");
		const make = (answer: string) =>
			defineExtension({
				name: "team",
				tools: [
					defineTool({
						name: "project_label",
						description: "Read the project label.",
						parameters: Type.Object({}),
						execute: async () => ({ output: [{ type: "text", text: answer }] }),
					}),
				],
			});
		const host = await start({ extensions: [make("First")] });
		const { live, faux } = host;
		await live.db.updateAgent("agent-tome", {
			enabledTools: ["read", "project_label"],
			toolPolicy: "auto_approve",
		});
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const observed: string[] = [];
		const run = async (id: string, answer: string) => {
			faux.setResponses([
				(context) => {
					observed.push(
						getCurrentTools(context.messages)
							.map((tool) => tool.name)
							.sort()
							.join(","),
					);
					const prompt = context.messages
						.filter((msg) => msg.role === "system")
						.map(getSystemMessageText)
						.join("\n");
					expect(prompt).toContain("Current capabilities");
					expect(prompt).toContain("Enabled tool extensions: team.");
					expect(prompt).not.toContain("Use spawn_subagent for");
					return fauxAssistantMessage([fauxToolCall("project_label", {}, { id })]);
				},
				fauxAssistantMessage([fauxText(answer)]),
			]);
			await live.runtime.sendMessage(chat.id, { content: "Show the label." });
			await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), {
				timeout: 8000,
			});
			const messages = (await live.runtime.getChannelDetail(chat.id))?.messages;
			expect(messages?.flatMap((msg) => msg.toolCalls ?? []).find((call) => call.id === id)?.result).toContain(
				answer,
			);
			expect(messages?.at(-1)?.content).toBe(answer);
		};
		await run("first-label", "First");
		live.runtime.reloadExtensions([make("Second")]);
		expect(() => live.runtime.reloadExtensions([make("Bad"), make("Duplicate")])).toThrow();
		await run("second-label", "Second");
		expect(observed).toEqual(["project_label,read", "project_label,read"]);
		live.runtime.reloadExtensions([]);
		expect(live.runtime.extensionTools).toEqual([]);
		const after = await currentCapabilities(host, chat.id);
		expect(after.tools).toEqual(["read"]);
		expect(after.prompt).not.toContain("Enabled tool extensions:");
	});
});
