import { conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { expect, it } from "vitest";
import { EventHub } from "../../../src/http/websocket-events.js";
import { openEventsWs, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { ChannelStreams } from "../server/channel-streams.js";
import { chatStreamEvent } from "../server/live-reply.js";

it("routes deeper nested tool events to the conversation while preserving the immediate parent", () => {
	const event = chatStreamEvent({
		type: "tool_progress",
		conversationId: conversationId(1),
		runId: "leaf",
		conversationRunId: "current",
		parentRunId: "branch",
		parentCallId: "root/branch",
		callId: "part",
		output: "reading",
		droppedBytes: 0,
		droppedLines: 0,
	});
	expect(event).toMatchObject({ runId: "current", parentRunId: "branch", callId: "root/branch/part" });
});

it("shows a new attempt's live text when reconnecting after a retryable error", async () => {
	const { server, api } = await startServer();
	const model = fauxProvider({ provider: "faux-a2a", tokensPerSecond: 8, tokenSize: { min: 1, max: 1 } });
	server.auth.models.setProvider(model.provider);
	model.setResponses([
		fauxAssistantMessage("Old", { stopReason: "error", errorMessage: "429 rate limit exceeded" }),
		fauxAssistantMessage("New ".repeat(100)),
	]);
	const { id } = await server.runtime.createChannel({ agentId: "agent-tome" });
	const { ws, events } = await openEventsWs(server);
	try {
		const { runId } = await server.runtime.sendMessage(id, { content: "Write the next section." });
		const scheduled = await waitFor(() => events.find((e) => e.type === "stream.retry_scheduled"));
		expect(scheduled).toMatchObject({ channelId: id, runId, retry: { attempt: 1, retryAt: expect.any(Number) } });
		expect(JSON.stringify(scheduled)).not.toContain("rate limit");
		const list = (await api("/api/activity/tasks")).data;
		expect(list).toMatchObject([{ channelId: id, phase: "retrying" }]);
		expect(JSON.stringify(list)).not.toMatch(/Write the next section|Old|rate limit|runId/);
		await waitFor(() => events.find((e) => e.type === "stream.text_delta" && e.delta === "New "));
		const detail = await server.runtime.getChannelDetail(id);
		expect(detail?.messages.at(-1)?.stopReason).toBe("error");
		expect((await api("/api/activity/tasks")).data).toMatchObject([{ channelId: id, phase: "replying" }]);
		expect(detail?.streaming.retry).toBeUndefined();
		expect(detail?.streaming).toMatchObject({ active: true, runId, text: expect.stringMatching(/^New /) });
	} finally {
		ws.close();
		await server.runtime.stopChannel(id);
	}
});

it("counts a parked tool again only after it resumes, without dropping a running sibling", async () => {
	const { server } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const events = new EventHub();
	const streams = new ChannelStreams(
		server.db,
		events,
		async () => chat,
		async () => {},
	);
	const run = { conversationId: conversationId(chat.runtimeConversationId), runId: "current" };
	const count = async () => {
		await streams.drain();
		return streams.activityByRun().get(run.runId)?.runningTools ?? 0;
	};
	try {
		streams.enqueue({ ...run, type: "run_start" });
		const first = { ...run, type: "tool_start", callId: "one", name: "read" } as const;
		streams.enqueue(first);
		streams.enqueue({ ...first, callId: "two" });
		expect(await count()).toBe(2);
		const parked = chatStreamEvent({ ...run, type: "tool_parked", callId: "one", kind: "sleep" });
		if (parked) streams.enqueue(parked);
		expect(await count()).toBe(1);
		streams.enqueue(first);
		expect(await count()).toBe(2);
	} finally {
		events.close();
	}
});
