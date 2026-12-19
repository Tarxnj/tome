import { expect, it, vi } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { conversationId, UserEntry } from "@tome/agent";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start } = useChatHost();
it("recalls other private chats only within the requested profile and project and denies shared sessions", async () => {
	const { live, faux, call } = await start({
		phone: { origin: "https://owner.example.test", port: 0, sharing: true },
	});
	const { runtime, db } = live;
	const project = await db.createProject({ name: "Comets", projectMachine: "" });
	const profile = await db.createProfile({ name: "Clerk" });
	const chat = () => runtime.createChannel({ agentId: project.id });
	const before = await chat();
	const cross = await runtime.createChannel({ agentId: project.id, profileId: profile.id });
	const personal = await runtime.createChannel({ agentId: "agent-tome" });
	const active = await chat();
	for (const [channel, note] of [
		[before, "private"],
		[cross, "otherprofile"],
		[personal, "otherproject"],
		[active, "current"],
	] as const) {
		await runtime.store.appendEntries(conversationId(channel.runtimeConversationId), [
			{ kind: UserEntry.kind, timestamp: 1, data: { displayText: `topaz ${note}` } },
		]);
	}
	async function recall(id: string, workspace = false) {
		let reply = "";
		faux.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("search_history", { query: "topaz", ...(workspace && { scope: "workspace" }) }, { id })],
				{ stopReason: "toolUse" },
			),
			(ctx) => {
				reply = JSON.stringify(ctx.messages.filter((m) => m.role === "toolResult").at(-1));
				return fauxAssistantMessage("Checked");
			},
		]);
		await runtime.sendMessage(active.id, { content: "Find my earlier message." });
		await vi.waitFor(
			async () => {
				expect(await runtime.isChannelRunning(active.id)).toBe(false);
				expect(reply).toBeTruthy();
			},
			{ timeout: 6000 },
		);
		return reply;
	}
	const own = await recall("one");
	expect(own).toContain("topaz current");
	expect(own).not.toContain("topaz private");
	const other = await recall("two", true);
	expect(other).toContain("topaz private");
	expect(other).not.toMatch(/otherprofile|otherproject/);
	for (const target of [before, active]) {
		expect(
			(
				await call(`/api/channels/${target.id}/sharing`, {
					method: "POST",
					body: JSON.stringify({ role: "viewer", name: "Visitor" }),
				})
			).ok,
		).toBe(true);
		const next = await recall(target.id, true);
		expect(next).not.toContain("topaz private");
		if (target === active) expect(next).not.toContain("topaz current");
	}
}, 20000);
