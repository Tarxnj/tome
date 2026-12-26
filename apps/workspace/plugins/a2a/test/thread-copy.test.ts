import { fauxAssistantMessage, fauxText, fauxThinking } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { AgentContextState } from "../../../src/agent-context.js";
import { acceptCopy } from "../server/thread-copy.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

it("copies only reviewed conversation text to a separate host once, without launching a task", async () => {
	const local = await startServer(),
		remote = await startServer();
	const agentId = "agent-tome";
	await remote.server.db.updateAgent(agentId, { a2aExposed: true });
	const peer = await local.server.a2a.addPeer({
		name: "Studio",
		url: remote.server.url,
		authToken: remote.server.token,
	});
	const chat = await local.server.runtime.createChannel({ agentId, readOnly: true });
	const review = () => local.api<{ text: string; digest: string }>(`/api/channels/${chat.id}/handoff`);
	const copy = (digest: string) =>
		local.api<{ taskId: string; state: string }>(`/api/a2a/peers/${peer.id}/tasks`, {
			method: "POST",
			body: JSON.stringify({ action: "copy", channelId: chat.id, digest }),
		});
	const ready = Promise.withResolvers<void>();
	local.faux.setResponses([
		async () => {
			await ready.promise;
			return fauxAssistantMessage([fauxThinking("hidden thoughts"), fauxText("Plan A")]);
		},
	]);
	await local.server.runtime.sendMessage(chat.id, { content: "Make a plan" });
	try {
		expect((await review()).status).toBe(409);
	} finally {
		ready.resolve();
	}
	await waitFor(async () => !(await local.server.runtime.isChannelRunning(chat.id)) || undefined);
	const draft = await review();
	expect(draft.status).toBe(200);
	expect(draft.data.text).toContain("Make a plan");
	expect(draft.data.text).toContain("Plan A");
	expect(draft.data.text).not.toContain("hidden thoughts");
	expect((await copy("0".repeat(64))).status).toBe(409);
	const [first, duplicate] = await Promise.all([copy(draft.data.digest), copy(draft.data.digest)]);
	expect(duplicate.status).toBe(200);
	expect(duplicate.data.taskId).toBe(first.data.taskId);
	expect(first.status).toBe(200);
	expect(first.data.state).toBe("copied");
	expect((await copy(draft.data.digest)).data.taskId).toBe(first.data.taskId);
	const chats = await remote.server.runtime.listChannels();
	expect(chats).toHaveLength(1);
	const copied = await remote.server.runtime.getChannelDetail(first.data.taskId);
	expect(copied?.channel.busy).toBe(false);
	expect(copied?.readOnly).toBe(true);
	expect(copied?.messages[0]?.content).toContain(draft.data.text);
	expect((await local.server.runtime.getChannelDetail(chat.id))?.messages).toHaveLength(2);
	remote.faux.setResponses([
		(ctx) => fauxAssistantMessage(JSON.stringify(ctx.messages).includes("Plan A") ? "Continued" : "Missing"),
	]);
	await remote.server.runtime.sendMessage(first.data.taskId, { content: "Continue" });
	await waitFor(
		async () =>
			(await remote.server.runtime.getChannelDetail(first.data.taskId))?.messages.some(
				(m) => m.content === "Continued",
			) || undefined,
	);
	expect((await copy(draft.data.digest)).data.taskId).toBe(first.data.taskId);
	expect((await remote.server.runtime.getChannelDetail(first.data.taskId))?.messages).toHaveLength(3);
	await remote.server.db.updateAgent(agentId, { a2aExposed: false });
	expect((await copy(draft.data.digest)).status).toBe(502);
});

it("recovers a read-only copy after an interrupted binding and never reopens a deleted copy", async () => {
	const {
		server: { db, runtime },
	} = await startServer();
	const agentId = "agent-tome";
	await db.updateAgent(agentId, { a2aExposed: true });
	const copy = () =>
		acceptCopy(db, runtime, { agentId, text: "Reviewed history", readOnly: true, digest: "a".repeat(64) });
	const put = runtime.store.putState.bind(runtime.store);
	const interrupt = vi.spyOn(runtime.store, "putState").mockImplementation(async (...args) => {
		if (args[1] === AgentContextState.namespace) throw new Error("Interrupted");
		return put(...args);
	});
	try {
		await expect(copy()).rejects.toThrow("Interrupted");
	} finally {
		interrupt.mockRestore();
	}
	const { result } = await copy();
	if (!result) throw new Error("No receipt");
	const detail = await runtime.getChannelDetail(result.id);
	expect(detail?.readOnly).toBe(true);
	expect(detail?.messages).toHaveLength(1);
	await runtime.deleteChannel(result.id);
	await expect(copy()).rejects.toMatchObject({ status: 410 });
	expect(await runtime.listChannels()).toHaveLength(0);
});
