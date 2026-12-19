import { AGENT_STATE_NS, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("chat sends", () => {
	const { start, stop } = useChatHost();
	function post(call: Awaited<ReturnType<typeof start>>["call"], path: string, body: object) {
		return call(path, { method: "POST", body: JSON.stringify(body) });
	}

	it("accepts simultaneous retries once, recovers the same receipts after restart and allows intentional repeats", async () => {
		const { call, live, faux } = await start();
		let calls = 0;
		const answer = () => fauxAssistantMessage(`answer ${++calls}`);
		faux.setResponses([answer, answer, answer, answer]);
		const opening = { message: "Hello", requestId: "first" };
		const create = async () => {
			const response = await post(call, "/api/channels", opening);
			expect(response.status).toBe(201);
			return response.json();
		};
		const [first, retry] = await Promise.all([create(), create()]);
		expect(retry.channel.id).toBe(first.channel.id);
		expect(first.submissionId).toBeTypeOf("number");
		expect(retry.submissionId).toBe(first.submissionId);
		const id = first.channel.id;
		await expect.poll(() => live.runtime.isChannelRunning(id)).toBe(false);
		const path = `/api/channels/${id}/messages`;
		const next = { content: "Hello", requestId: "next" };
		const second = await (await post(call, path, next)).json();
		expect(second.submissionId).not.toBe(first.submissionId);
		await expect.poll(() => live.runtime.isChannelRunning(id)).toBe(false);
		expect(calls).toBe(2);
		await stop();
		const reopened = await start();
		reopened.faux.setResponses([answer, answer]);
		const created = await (await post(reopened.call, "/api/channels", opening)).json();
		expect(created.channel.id).toBe(id);
		expect(created.submissionId).toBe(first.submissionId);
		expect((await (await post(reopened.call, path, next)).json()).submissionId).toBe(second.submissionId);
		expect((await post(reopened.call, path, { ...next, content: "changed" })).status).toBe(409);
		expect((await post(reopened.call, "/api/channels", { ...opening, readOnly: true })).status).toBe(409);
		expect(await reopened.live.runtime.listChannels()).toHaveLength(1);
		expect(await reopened.live.runtime.isChannelRunning(id)).toBe(false);
		expect(calls).toBe(2);
		expect((await post(reopened.call, path, { ...next, requestId: "again" })).status).toBe(200);
		await expect.poll(() => calls).toBe(3);
		await expect.poll(() => reopened.live.runtime.isChannelRunning(id)).toBe(false);
		await reopened.live.runtime.deleteChannel(id);
		expect((await post(reopened.call, "/api/channels", opening)).status).toBe(410);
		expect(await reopened.live.runtime.listChannels()).toHaveLength(0);
	});

	it("does not roll back newer settings when a client retries an older message", async () => {
		const { live, call, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const path = `/api/channels/${chat.id}/messages`;
		const body = { requestId: "request1", content: "Hello", thinkingLevel: "low" };
		faux.setResponses([fauxAssistantMessage("Ready")]);
		const accepted = await (await post(call, path, body)).json();
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		const update = await call(`/api/channels/${chat.id}`, {
			method: "PATCH",
			body: JSON.stringify({ thinkingLevel: "high" }),
		});
		expect(update.status).toBe(200);
		const id = conversationId(chat.runtimeConversationId);
		const state = await live.runtime.store.getState(id, AGENT_STATE_NS);
		expect(state).toMatchObject({ thinkingLevel: "high" });
		expect((await (await post(call, path, body)).json()).submissionId).toBe(accepted.submissionId);
		expect(await live.runtime.store.getState(id, AGENT_STATE_NS)).toEqual(state);
		expect((await live.db.getChannel(chat.id))?.thinkingLevel).toBe("high");
	});

	it("retrieves the answer for the requested submission even when another client has finished a later turn", async () => {
		const { live, call, faux } = await start();
		const options = { agentId: "agent-tome" };
		const chat = await live.runtime.createChannel(options);
		const other = await live.runtime.createChannel(options);
		faux.setResponses([fauxAssistantMessage("first answer"), fauxAssistantMessage("second answer")]);
		const first = await (await post(call, `/api/channels/${chat.id}/messages`, { content: "first" })).json();
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		await live.runtime.sendMessage(chat.id, { content: "second" });
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		const result = (id: string) => call(`/api/channels/${id}/submissions/${first.submissionId}`);
		expect((await result(other.id)).status).toBe(404);
		expect(await (await result(chat.id)).json()).toEqual({ status: "done", content: "first answer" });
	});

	it("refuses an incomplete set of attachments before changing the model or admitting a message", async () => {
		const { live, call, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const filepath = "/api/attachments";
		const upload = await post(call, filepath, {
			filename: "note.txt",
			mimeType: "text/plain",
			dataBase64: "dGVzdA==",
		});
		expect(upload.status).toBe(201);
		const file = await upload.json();
		let calls = 0;
		faux.setResponses([() => fauxAssistantMessage(String(++calls))]);
		const path = `/api/channels/${chat.id}/messages`;
		for (const response of [
			await post(call, path, { content: "Inspect", attachmentIds: [file.id, "missing"] }),
			await post(call, "/api/channels", { attachmentIds: ["missing"] }),
		]) {
			expect(response.status).toBe(400);
			expect((await response.json()).error).toMatch(/reattach/i);
		}
		expect((await live.db.getAttachment(file.id))?.channelId).toBeNull();
		expect(await live.runtime.listChannels()).toHaveLength(1);
		const alt = fauxProvider({ provider: "other", models: [{ id: "alternate", name: "Alternate" }] });
		live.auth.models.setProvider(alt.provider);
		const state = () => live.runtime.store.getState(conversationId(chat.runtimeConversationId), AGENT_STATE_NS);
		const previous = await state();
		const rejected = await post(call, path, {
			content: "Hi",
			provider: "other",
			modelId: "alternate",
			skillSlug: "missing",
		});
		expect(rejected.status).toBe(400);
		expect(await state()).toEqual(previous);
		expect((await live.runtime.getChannelDetail(chat.id))?.messages).toEqual([]);
		expect(calls).toBe(0);
	});
});
