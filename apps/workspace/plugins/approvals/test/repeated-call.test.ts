import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { AssistantEntry, conversationId, defineExtension, wrapTool } from "@tome/agent";
import { expect, it, vi } from "vitest";
import { TomeDb } from "../../../src/storage/database.js";
import { waitFor } from "../../../test/host/fixtures/test-server.js";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start, stop, directory } = useChatHost();

it.each([false, true])("asks again for the same tool call ID on a later turn (restart %s)", async (restart) => {
	const execute = vi.fn(async () => ({ output: [{ type: "text" as const, text: "Read." }] }));
	const readTool = wrapTool("read", (tool) => ({ ...tool, execute }));
	const extensions = [defineExtension({ name: "counter", wraps: [readTool] })];
	let { live, faux } = await start({ extensions });
	const { id } = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	const read = () =>
		fauxAssistantMessage([fauxToolCall("read", { path: "note.txt" }, { id: "read" })], { stopReason: "toolUse" });
	faux.setResponses([read(), read(), fauxAssistantMessage("Finished.")]);
	const pending = async () => (await live.db.approvals.list({ channelId: id, status: "pending" }))[0];
	await live.runtime.sendMessage(id, { content: "Check the note twice." });
	const first = await waitFor(pending);
	expect(execute).not.toHaveBeenCalled();
	await live.runtime.decideApproval(first.id, "allow_once");
	const second = await waitFor(
		async () => (await pending()) ?? ((await live.runtime.isChannelRunning(id)) ? undefined : null),
	);
	expect(execute).toHaveBeenCalledOnce();
	if (!second) throw new Error("The second call never requested approval");
	expect(second.runId).toBe(first.runId);
	expect(second.toolCallId).toBe(first.toolCallId);
	expect(second.toolCallId).toBe("read");
	expect(second.id).not.toBe(first.id);
	if (restart) {
		await stop();
		({ live, faux } = await start({ extensions }));
		faux.setResponses([fauxAssistantMessage("Finished.")]);
	}
	await live.runtime.decideApproval(first.id, "allow_once");
	expect((await pending())?.id).toBe(second.id);
	await live.runtime.decideApproval(second.id, "deny");
	await expect.poll(() => live.runtime.isChannelRunning(id)).toBe(false);
	expect(execute).toHaveBeenCalledOnce();
	expect((await live.db.approvals.get(first.id))?.status).toBe("allow_once");
	expect((await live.db.approvals.get(second.id))?.status).toBe("deny");
	const detail = await live.runtime.getChannelDetail(id);
	expect(detail?.messages.flatMap((message) => message.toolCalls?.map((call) => call.status) ?? [])).toEqual([
		"done",
		"denied",
	]);
});

it("keeps legacy waits and undelivered decisions distinct from later calls after upgrading", async () => {
	const { live } = await start();
	const agentId = "agent-tome";
	const chat = await live.runtime.createChannel({ agentId });
	const calls = ["read", "waiting"].map((id) => fauxToolCall("read", { path: "note.txt" }, { id }));
	const [response] = await live.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage(calls)] },
	]);
	if (!response) throw new Error("Missing original response");
	await stop();
	const input = {
		agentId,
		channelId: chat.id,
		runId: "run",
		toolCallId: "read",
		toolName: "read",
		args: { path: "note.txt" },
		argsHash: "original",
		scope: "note.txt",
		reason: "Read the note",
	};
	const before = await TomeDb.open(directory());
	let decided: string;
	try {
		decided = (await before.approvals.request(input)).approval.id;
		await before.approvals.request({ ...input, toolCallId: "waiting" });
		await before.approvals.decide(decided, "allow_once");
		await before.sqlite.exec(`
			ALTER TABLE tome_app_approvals DROP COLUMN tool_call_id;
			ALTER TABLE tome_app_approvals DROP COLUMN response_id;
			ALTER TABLE tome_app_approvals RENAME COLUMN call_key TO tool_call_id;
		`);
	} finally {
		await before.close();
	}
	const after = await TomeDb.open(directory());
	try {
		const { approvals } = after;
		expect(await approvals.wakeKey(decided)).toBe("read");
		expect(await approvals.byRunCall("run", "waiting", response.id)).toMatchObject({
			status: "pending",
			callKey: "waiting",
		});
		expect(await approvals.byRunCall("run", "read", response.id)).toMatchObject({
			id: decided,
			status: "allow_once",
		});
		const later = response.id + 1;
		expect(await approvals.byRunCall("run", "read", later)).toBeUndefined();
		const first = await approvals.request({ ...input, responseId: later });
		const repeated = await approvals.request({ ...input, responseId: later });
		expect(first.inserted).toBe(true);
		expect(first.approval).toMatchObject({ status: "pending", toolCallId: "read" });
		expect(repeated.inserted).toBe(false);
		expect(repeated.approval.id).toBe(first.approval.id);
		expect(await after.sqlite.all("PRAGMA foreign_key_check")).toEqual([]);
	} finally {
		await after.close();
	}
});
