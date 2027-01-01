import { expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start, stop } = useChatHost();
const patch = (archived: boolean, ifUpdatedAt?: string) => ({
	method: "PATCH",
	body: JSON.stringify({ archived, ifUpdatedAt }),
});

it("keeps the archive across clients and restarts, and returns the chat on a new message", async () => {
	const { live, call } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const path = `/api/channels/${chat.id}`;
	const response = await call(path, patch(true, chat.updatedAt));
	expect(response.status).toBe(200);
	const saved = await response.json();
	expect(saved).toMatchObject({ id: chat.id, archived: true });
	expect(await (await call("/api/channels")).json()).toContainEqual(
		expect.objectContaining({ id: chat.id, archived: true }),
	);
	await stop();
	const reopened = await start();
	expect(await reopened.live.db.getChannel(chat.id)).toMatchObject({ archived: true });
	const restore = await reopened.call(path, patch(false, saved.updatedAt));
	expect(restore.status).toBe(200);
	const restored = await restore.json();
	expect(restored.archived).toBeFalsy();
	expect((await reopened.call(path, patch(true, chat.updatedAt))).status).toBe(409);
	expect((await reopened.call(path, patch(true, restored.updatedAt))).status).toBe(200);
	await reopened.live.db.updateChannel(chat.id, { lastReadAt: saved.updatedAt });
	expect(await reopened.live.db.getChannel(chat.id)).toMatchObject({ archived: true });
	await reopened.live.db.updateChannel(chat.id, { lastMessage: "Hello again" });
	expect((await reopened.live.db.getChannel(chat.id))?.archived).toBeFalsy();
});

it("rejects mixed settings, stale archive changes and active submissions", async () => {
	const { call, live } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const path = `/api/channels/${chat.id}`;
	expect((await call(path, patch(true))).status).toBe(400);
	expect(
		(
			await call(path, {
				method: "PATCH",
				body: JSON.stringify({ archived: true, ifUpdatedAt: chat.updatedAt, pinned: true }),
			})
		).status,
	).toBe(400);
	expect((await live.db.getChannel(chat.id))?.pinned).toBe(false);
	await live.db.updateChannel(chat.id, { lastMessage: "Something new" });
	expect((await call(path, patch(true, chat.updatedAt))).status).toBe(409);
	const current = await live.runtime.getChannelSummary(chat.id);
	const submission = live.runtime.sendMessage(chat.id, { content: "Ready?" });
	expect((await call(path, patch(true, current?.updatedAt))).status).toBe(409);
	await submission;
});
