import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("read receipts and settings", () => {
	const { start } = useChatHost();
	it("only acknowledges the displayed reply and never reorders the chat on read", async () => {
		const { live, call } = await start();
		const ch = await live.runtime.createChannel({ agentId: "agent-tome" });
		const time = "2026-01-03T12:00:00.000Z";
		const old = "2026-01-02T12:00:00.000Z";
		await live.db.updateChannel(ch.id, {
			lastMessage: "New",
			lastMessageAt: time,
			lastMessageRole: "assistant",
			lastReadAt: old,
		});
		await live.db.sqlite.run("UPDATE tome_app_channels SET updated_at=? WHERE id=?", time, ch.id);
		const ack = async (at: string) =>
			expect(
				(await call(`/api/channels/${ch.id}/read?at=${encodeURIComponent(at)}`, { method: "POST" })).status,
			).toBe(200);
		await ack(old);
		expect(await live.db.getChannel(ch.id)).toMatchObject({ lastReadAt: old, updatedAt: time });
		await ack(time);
		await ack(old);
		await ack(time);
		expect(await live.db.getChannel(ch.id)).toMatchObject({ lastReadAt: time, updatedAt: time });
	});
	it("retains channel defaults and rejects invalid controls before creating or sending work", async () => {
		const { call, live } = await start();
		const post = (data: object, path = "/api/channels") => call(path, { method: "POST", body: JSON.stringify(data) });
		for (const body of [
			{ agentId: "" },
			{ agentId: null },
			{ readOnly: "yes" },
			{ approvalMode: "unknown" },
			{ thinkingLevel: "unknown" },
		]) {
			expect((await post(body)).status).toBe(400);
		}
		expect(await live.runtime.listChannels()).toHaveLength(0);
		const response = await post({ readOnly: true, approvalMode: "ask_always" });
		expect(response.status).toBe(201);
		const { channel } = await response.json();
		expect(channel).toMatchObject({ agentId: "agent-tome", approvalMode: "ask_always" });
		const path = `/api/channels/${channel.id}/messages`;
		for (const body of [{}, { content: "Hello", delivery: "force" }, { attachmentIds: [false] }]) {
			expect((await post(body, path)).status).toBe(400);
		}
		expect(await live.runtime.getChannelDetail(channel.id)).toMatchObject({ readOnly: true, messages: [] });
	});
});
