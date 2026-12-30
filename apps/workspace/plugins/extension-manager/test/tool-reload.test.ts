import { conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("tool reload", () => {
	const { start, stop, currentCapabilities } = useChatHost();

	it("withdraws document tools with Notes and restores only the profile selection after restart", async () => {
		const agentId = "agent-tome";
		const open = () => start({ disabledExtensions: ["codemode"] });
		let host = await open();
		await host.live.db.updateAgent(agentId, { enabledTools: ["read", "read_document", "edit_document"] });
		const chat = await host.live.runtime.createChannel({ agentId });
		async function state() {
			const { tools } = await currentCapabilities(host, chat.id);
			const { disabledExtensions } = await (await host.call("/api/bootstrap")).json();
			return { tools, hidden: disabledExtensions.includes("documents") };
		}
		async function notes(enabled: boolean) {
			const response = await host.call("/api/optional-apps", {
				method: "POST",
				body: JSON.stringify({ name: "notes", enabled }),
			});
			expect(response.status).toBe(200);
			return state();
		}
		const on = { tools: ["edit_document", "read", "read_document"], hidden: false };
		const off = { tools: ["read"], hidden: true };
		expect(await state()).toEqual(on);
		const disabled = await notes(false);
		await stop();
		host = await open();
		expect(await state()).toEqual(off);
		const enabled = await notes(true);
		expect({ disabled, enabled }).toEqual({ disabled: off, enabled: on });
	});

	it("waits for accepted runs to finish before withdrawing document tools", async () => {
		const { live, call } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const id = conversationId(chat.runtimeConversationId);
		const { store } = live.runtime;
		await store.admitSubmission(
			id,
			{ type: "input", content: "Read a document" },
			{ now: Date.now(), runIdFactory: () => "accepted" },
		);
		const disable = () =>
			call("/api/optional-apps", {
				method: "POST",
				body: JSON.stringify({ name: "notes", enabled: false }),
			});
		expect((await disable()).status).toBe(409);
		await store.clearActiveRun(id, "accepted");
		expect((await disable()).status).toBe(200);
	});

	it.each(["host", "disabled app"])("retains document tool restrictions from the %s", async (source) => {
		const host = await start(
			source === "host"
				? { disabledExtensions: ["documents", "codemode"] }
				: {
						disabledExtensions: ["codemode"],
						appExtensions: [{ name: "extra-notes", toolGroups: ["documents"] }],
						disabledApps: ["extra-notes"],
					},
		);
		for (const enabled of [false, true]) {
			const response = await host.call("/api/optional-apps", {
				method: "POST",
				body: JSON.stringify({ name: "notes", enabled }),
			});
			expect(response.status).toBe(200);
		}
		const chat = await host.live.runtime.createChannel({ agentId: "agent-tome" });
		const { tools } = await currentCapabilities(host, chat.id);
		expect(tools).not.toContain("read_document");
		expect((await (await host.call("/api/bootstrap")).json()).disabledExtensions).toContain("documents");
	});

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
