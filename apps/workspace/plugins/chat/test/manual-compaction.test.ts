import { AssistantEntry, UserEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import type { ChannelDetail } from "@tome/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { definePlugin } from "../../../src/extensions/v1.js";
import { openEventsWs, startServer } from "../../../test/host/fixtures/test-server.js";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("compaction recovery", () => {
	const { start, stop } = useChatHost();
	afterEach(() => {
		vi.useRealTimers();
	});

	async function suspendSummary() {
		vi.setSystemTime(Date.now());
		const provider = "plugin.history";
		const faux = fauxProvider({ provider, models: [{ id: "studio" }] });
		const options = {
			appExtensions: [definePlugin({ name: "history", version: "1", agent: { providers: [faux.provider] } })],
		};
		const { live } = await start(options);
		const chat = await live.runtime.createChannel({ agentId: "agent-tome", provider, modelId: "studio" });
		await live.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
			{ kind: UserEntry.kind, model: [{ role: "user", content: "Remember Friday.", timestamp: 1 }] },
			{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("project history ".repeat(8000))] },
		]);
		faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" })]);
		const pending = live.runtime.compactChannel(chat.id).catch((error: unknown) => error);
		await vi.waitFor(
			async () => {
				const graph = await live.runtime.taskGraph();
				expect(graph.nodes.some((node) => node.blocked.some((block) => block.kind === "sleep"))).toBe(true);
			},
			{ timeout: 4000 },
		);
		const active = (await live.runtime.getChannelDetail(chat.id))?.compaction;
		if (!active?.runId || !active.retryAt) throw new Error("Expected a paused compaction");
		expect(active.retryAt).toBeGreaterThan(Date.now());
		await stop();
		await pending;
		return { chat, active: { ...active, runId: active.runId, retryAt: active.retryAt }, options, faux };
	}

	it("restores a waiting compaction before the next model attempt", async () => {
		const { chat, active, options } = await suspendSummary();
		const { live: reopened } = await start(options);
		expect((await reopened.runtime.getChannelDetail(chat.id))?.compaction).toEqual(active);
		await expect(reopened.runtime.compactChannel(chat.id)).rejects.toThrow(/already being compacted/);
		await reopened.runtime.cancelCompaction(chat.id, active.runId);
		expect((await reopened.runtime.getChannelDetail(chat.id))?.compaction).toBeUndefined();
	});

	it("summarizes once when the retry came due while the host was stopped", async () => {
		const { chat, active, options, faux } = await suspendSummary();
		const callsBeforeRestart = faux.state.callCount;
		faux.setResponses([fauxAssistantMessage("The launch is Friday.")]);
		vi.setSystemTime(active.retryAt + 1);
		const { live } = await start(options);
		const summaries = async (host: typeof live) => {
			const detail = await host.runtime.getChannelDetail(chat.id);
			return detail?.messages.filter((message) => message.isCompaction).map((message) => message.content);
		};
		await expect.poll(() => summaries(live), { timeout: 3000 }).toEqual(["The launch is Friday."]);
		await stop();
		const { live: reopened } = await start(options);
		expect(await summaries(reopened)).toEqual(["The launch is Friday."]);
		expect(faux.state.callCount).toBe(callsBeforeRestart + 1);
	});
});

it.each(["finish", "cancel"])("tracks one manual compaction per chat through %s", async (action) => {
	const { api, server, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const other = await server.runtime.createChannel({ agentId: "agent-tome" });
	await server.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: UserEntry.kind, model: [{ role: "user", content: "The deadline is Friday.", timestamp: 1 }] },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("project history ".repeat(8000))] },
		{ kind: UserEntry.kind, model: [{ role: "user", content: "Next steps?", timestamp: 2 }] },
	]);
	const answer = Promise.withResolvers<void>();
	const summarize = vi.fn(async () => {
		await answer.promise;
		return fauxAssistantMessage("Finish on Friday.");
	});
	faux.setResponses([summarize]);
	const { ws, events } = await openEventsWs(server);
	const path = `/api/channels/${chat.id}`;
	const detail = async () => (await api<ChannelDetail>(`${path}?history=page`)).data;
	const start = () => api(`${path}/compact`, { method: "POST", body: "{}" });
	const cancel = (id: string, runId: string) =>
		api(`/api/channels/${id}/compact?runId=${encodeURIComponent(runId)}`, { method: "DELETE" });
	const pending = start();
	try {
		await vi.waitFor(() => expect(summarize).toHaveBeenCalledOnce(), { timeout: 4000 });
		const current = await detail();
		expect(current.compaction).toMatchObject({ mode: "manual", runId: expect.any(String) });
		expect(current.streaming.active).toBe(false);
		expect((await server.runtime.getChannelDetail(other.id))?.compaction).toBeUndefined();
		const runId = current.compaction?.runId;
		if (!runId) throw new Error("Missing compaction run");
		expect((await start()).status).toBe(409);
		expect(
			(
				await api(`${path}/messages`, {
					method: "POST",
					body: JSON.stringify({ content: "Keep this draft." }),
				})
			).status,
		).toBe(409);
		expect((await cancel(other.id, runId)).status).toBe(409);
		expect((await cancel(chat.id, "old-run")).status).toBe(409);
		expect((await detail()).compaction?.runId).toBe(runId);
		if (action === "cancel") {
			expect((await cancel(chat.id, runId)).status).toBe(200);
			expect((await pending).data).toMatchObject({
				status: "failed",
				cancelled: true,
				error: "Compaction cancelled.",
			});
		} else {
			answer.resolve();
			expect((await pending).data).toMatchObject({ status: "compacted" });
		}
		const done = await detail();
		expect(done.compaction).toBeUndefined();
		expect(done.messages.filter((message) => message.isCompaction)).toHaveLength(action === "cancel" ? 0 : 1);
		if (action === "finish") {
			expect(done.messages.find((message) => message.isCompaction)?.content).toBe("Finish on Friday.");
		}
		expect(done.messages[0]?.content).toBe("The deadline is Friday.");
		expect(summarize).toHaveBeenCalledOnce();
		await vi.waitFor(() => {
			expect(
				events.filter((event) => event.type === "compaction.updated" && event.channelId === chat.id).length,
			).toBeGreaterThanOrEqual(2);
		});
	} finally {
		answer.resolve();
		await pending;
		ws.close();
	}
});

it("does not start a manual model request while the selected profile is paused", async () => {
	const { server, faux, api } = await startServer();
	const profile = await server.db.createProfile({ name: "Reports" });
	const project = await server.db.createProject({ name: "News", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: project.id, profileId: profile.id });
	await server.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: UserEntry.kind, model: [{ role: "user", content: "Remember June.", timestamp: 1 }] },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("past reports ".repeat(9000))] },
	]);
	const report = vi.fn(() => fauxAssistantMessage("Ready for June."));
	faux.setResponses([report]);
	const compact = () => api(`/api/channels/${chat.id}/compact`, { method: "POST", body: "{}" });
	await server.db.updateAgent(profile.id, { paused: true });
	expect((await compact()).status).toBe(409);
	expect(report).not.toHaveBeenCalled();
	await server.db.updateAgent(profile.id, { paused: false });
	expect((await compact()).data).toMatchObject({ status: "compacted" });
	expect(report).toHaveBeenCalledOnce();
});
