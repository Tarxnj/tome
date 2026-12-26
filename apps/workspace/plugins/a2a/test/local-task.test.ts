import { fauxAssistantMessage } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { messageResult } from "../../chat/server/message-receipts.js";
import { reviewChat } from "../server/thread-copy.js";

const input = { agentId: "agent-tome", prompt: "First question" };

it("returns the admitted answer even when a second turn is already in the chat", async () => {
	const { server, faux } = await startServer();
	const { runtime } = server;
	faux.setResponses([fauxAssistantMessage("First answer"), fauxAssistantMessage("Another answer")]);
	const submit = runtime.sendMessage.bind(runtime);
	const spy = vi.spyOn(runtime, "sendMessage").mockImplementationOnce(async (id, body, origin) => {
		const first = await submit(id, body, origin);
		await expect.poll(() => messageResult(server, id, first.submissionId)).toMatchObject({ status: "done" });
		const second = await submit(id, { content: "Second question" }, "automation");
		await expect.poll(() => messageResult(server, id, second.submissionId)).toMatchObject({ status: "done" });
		return first;
	});
	try {
		const answer = await runtime.runA2aTask(input);
		expect(answer).toMatchObject({ state: "completed", output: "First answer" });
		expect((await runtime.getChannelDetail(answer.channelId))?.messages.at(-1)?.content).toBe("Another answer");
	} finally {
		spy.mockRestore();
	}
});

it("declines an empty or absent conversation and cleans up only the new one if the model is unavailable", async () => {
	const { server } = await startServer();
	const { runtime } = server;
	await expect(runtime.runA2aTask({ ...input, existingChannelId: "absent" })).rejects.toThrow(/not found/);
	const chat = await runtime.createChannel({ agentId: input.agentId, startedBy: "a2a" });
	await expect(reviewChat(runtime, chat.id)).rejects.toThrow(/visible text/);
	server.auth.models.deleteProvider("faux-a2a");
	await expect(runtime.runA2aTask({ ...input, existingChannelId: chat.id })).rejects.toThrow(/No AI provider/);
	await expect(runtime.runA2aTask(input)).rejects.toThrow(/No AI provider/);
	expect((await runtime.listChannels()).map((c) => c.id)).toEqual([chat.id]);
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const remove = vi.spyOn(runtime, "deleteChannel").mockRejectedValueOnce(new Error("Locked"));
	try {
		await expect(runtime.runA2aTask(input)).rejects.toThrow(/No AI provider/);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("failed conversation"));
	} finally {
		warn.mockRestore();
		remove.mockRestore();
	}
});

it("reports an aborted response and the provider failure without echoing the user's message", async () => {
	const { server, faux } = await startServer();
	faux.setResponses([
		fauxAssistantMessage("", { stopReason: "aborted", errorMessage: "Cancelled" }),
		fauxAssistantMessage("", { stopReason: "error", errorMessage: "No quota" }),
	]);
	expect(await server.runtime.runA2aTask(input)).toMatchObject({ state: "canceled", output: "" });
	expect(await server.runtime.runA2aTask(input)).toMatchObject({
		state: "failed",
		output: "",
		error: expect.stringContaining("No quota"),
	});
});

it("declines a text copy while a helper is still working", async () => {
	const { server } = await startServer();
	const agentId = input.agentId;
	const parent = await server.runtime.createChannel({ agentId });
	const child = await server.runtime.createChannel({ agentId, parentChannelId: parent.id, startedBy: "subagent" });
	const helper = await server.db.createSubagent({
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		role: "Review",
		task: "Review changes",
		kind: "subagent",
		readOnly: true,
	});
	await expect(reviewChat(server.runtime, parent.id)).rejects.toThrow(/Wait for/);
	await server.db.updateSubagent(helper.id, { status: "waiting_approval" });
	await expect(reviewChat(server.runtime, parent.id)).rejects.toThrow(/Wait for/);
});
