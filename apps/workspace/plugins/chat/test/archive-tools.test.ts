import { expect, it, vi } from "vitest";
import { EventHub } from "../../../src/http/websocket-events.js";
import { manageArchive } from "../server/archive-actions.js";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";

const { start, currentCapabilities } = useChatHost();
const agentId = "agent-tome";
const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

it("limits the archive to an authorized owner's other private chats in this profile and project", async () => {
	const host = await start({ phone: { origin: "https://owner.example.test", port: 0, sharing: true } });
	const {
		call,
		live: { db, runtime },
	} = host;
	const agentId = (await db.createProject({ name: "Current", projectMachine: "" })).id;
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const target = await runtime.createChannel({ agentId });
	const shared = await runtime.createChannel({ agentId });
	const project = await db.createProject({ name: "Other", projectMachine: "" });
	const distant = await runtime.createChannel({ agentId: project.id });
	const profile = await db.createProfile({ name: "Plus" });
	const foreign = await runtime.createChannel({ agentId, profileId: profile.id });
	expect((await call(`/api/channels/${shared.id}/sharing`, post({ role: "viewer", name: "Reader" }))).ok).toBe(true);
	expect((await currentCapabilities(host, chat.id)).tools).not.toContain("manage_archive");
	expect((await call(`/api/channels/${chat.id}/device-work`, post({ action: "grant" }))).ok).toBe(true);
	expect((await currentCapabilities(host, chat.id)).tools).toContain("manage_archive");
	const invoke = (args: Record<string, string>) => toolTurn(host, chat.id, "manage_archive", args);
	for (const [action, reason] of [
		["list", "List chats before choosing one"],
		["archive", "Use the chat id and ifUpdatedAt"],
		["remove", "Include the title"],
	] as const) {
		const result = await invoke({ action, id: target.id });
		expect(result.isError).toBe(action !== "remove");
		expect(result.text).toContain(reason);
	}
	expect(await db.approvals.list({ status: "pending", channelId: chat.id })).toEqual([]);
	const listed = await invoke({ action: "list" });
	expect(listed.isError).toBe(false);
	expect(JSON.parse(listed.text).chats).toMatchObject([{ id: target.id, archived: false }]);
	for (const other of [chat, shared, distant, foreign]) {
		expect((await invoke({ action: "archive", id: other.id, ifUpdatedAt: other.updatedAt })).isError).toBe(true);
		expect((await db.getChannel(other.id))?.archived).toBeFalsy();
	}
	const events = new EventHub();
	try {
		const staleOwner = { ...chat, profileId: profile.id };
		const attempt = manageArchive(
			{ db, runtime, events },
			staleOwner,
			{ action: "archive", id: foreign.id, ifUpdatedAt: foreign.updatedAt },
			vi.fn(),
		);
		await expect(attempt).rejects.toThrow("This chat cannot manage the archive");
		expect((await db.getChannel(foreign.id))?.archived).toBeFalsy();
	} finally {
		await events.close();
	}
	const result = await invoke({ action: "archive", id: target.id, ifUpdatedAt: target.updatedAt });
	expect(result.isError).toBe(false);
	expect(await db.getChannel(target.id)).toMatchObject({ archived: true });
	expect((await invoke({ action: "restore", id: target.id, ifUpdatedAt: target.updatedAt })).isError).toBe(true);
	expect(
		(await invoke({ action: "restore", id: target.id, ifUpdatedAt: JSON.parse(result.text).updatedAt })).isError,
	).toBe(false);
	expect((await db.getChannel(target.id))?.archived).toBeFalsy();
});

it("requires a fresh confirmation even on auto approval and rechecks the archived version after the decision", async () => {
	const host = await start();
	const {
		call,
		live: { db, runtime },
	} = host;
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const target = await runtime.createChannel({ agentId });
	const path = `/api/channels/${target.id}`;
	await call(`/api/channels/${chat.id}/device-work`, post({ action: "grant" }));
	const archive = async (ifUpdatedAt: string) => {
		const res = await call(path, { method: "PATCH", body: JSON.stringify({ archived: true, ifUpdatedAt }) });
		expect(res.ok).toBe(true);
		return res.json();
	};
	async function remove(ifUpdatedAt: string, decision: "allow_once" | "deny", change?: () => Promise<unknown>) {
		const list = await toolTurn(host, chat.id, "manage_archive", { action: "list" });
		const { title } = JSON.parse(list.text).chats[0];
		const reply = toolTurn(host, chat.id, "manage_archive", { action: "remove", id: target.id, ifUpdatedAt, title });
		const approval = await vi.waitUntil(
			async () => (await db.approvals.list({ status: "pending", channelId: chat.id }))[0],
			{ timeout: 4000 },
		);
		expect(approval.toolName).toBe("manage_archive");
		expect(approval.scope).toBe("policy:confirm-once");
		expect(approval.reason).toContain(title);
		await change?.();
		await runtime.decideApproval(approval.id, decision);
		return reply;
	}
	const first = await archive(target.updatedAt);
	await remove(first.updatedAt, "deny");
	expect(await db.getChannel(target.id)).toBeDefined();
	const stale = await remove(first.updatedAt, "allow_once", () =>
		db.updateChannel(target.id, { lastMessage: "Keep this chat" }),
	);
	expect(stale.isError).toBe(true);
	const latest = (await (await call(path)).json()).channel;
	expect(latest.lastMessage).toBe("Keep this chat");
	const next = await archive(latest.updatedAt);
	expect((await remove(next.updatedAt, "allow_once")).isError).toBe(false);
	expect(await db.getChannel(target.id)).toBeUndefined();
});
