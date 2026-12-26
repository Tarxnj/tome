import {
	configureAgent,
	conversationId,
	createRuntime,
	LiveStreamHub,
	SqliteConversationStore,
	UserEntry,
} from "@tome/agent";
import { CONTEXT_COMPACTION_ID } from "@tome/agent/workflows";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { describe, expect, it, vi } from "vitest";
import { EventHub } from "../../../src/http/websocket-events.js";
import { ChannelStreams } from "../server/channel-streams.js";
import { TomeDb } from "../../../src/storage/database.js";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("live compaction status", () => {
	const { start, stop, directory } = useChatHost();
	async function history() {
		const { live, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const id = conversationId(chat.runtimeConversationId);
		await configureAgent(live.runtime.store, id, { compaction: { keepRecentTokens: 1, backgroundTokens: 200_000 } });
		await live.runtime.store.appendEntries(id, [
			{ kind: UserEntry.kind, model: [{ role: "user", content: "First request.", timestamp: 1 }] },
			{ kind: UserEntry.kind, model: [{ role: "user", content: "Keep this.", timestamp: 2 }] },
		]);
		return { live, faux, chat, id };
	}

	it("removes a settled background summary even when its final notification is lost", async () => {
		const { live, faux, chat } = await history();
		const publish = LiveStreamHub.prototype.publish;
		let dropped = 0;
		const stream = vi.spyOn(LiveStreamHub.prototype, "publish").mockImplementation(function (
			this: LiveStreamHub,
			event,
		) {
			if (event.type === "compaction_end") dropped++;
			else publish.call(this, event);
		});
		const release = Promise.withResolvers<void>();
		const respond = async () => {
			await release.promise;
			return fauxAssistantMessage("Summary or answer.");
		};
		try {
			faux.setResponses([respond, respond]);
			await live.runtime.sendMessage(chat.id, { content: "Continue." });
			const detail = () => live.runtime.getChannelDetail(chat.id);
			await expect.poll(async () => (await detail())?.compaction?.mode).toBe("background");
			release.resolve();
			await expect.poll(async () => (await live.runtime.taskGraph()).nodes).toHaveLength(0);
			expect(dropped).toBe(1);
			expect((await detail())?.messages.some((message) => message.isCompaction)).toBe(true);
			await expect.poll(async () => (await detail())?.compaction, { timeout: 1500 }).toBeUndefined();
		} finally {
			release.resolve();
			stream.mockRestore();
		}
	});

	it("clears a late compaction notice when the engine no longer has the run", async () => {
		const { live, chat, id } = await history();
		const engine = await SqliteDurableEngine.open(live.db.sqlite, { readOnly: true });
		const events = new EventHub();
		const streams = new ChannelStreams(
			live.db,
			events,
			async () => chat,
			async () => {},
		);
		const updates: (string | undefined)[] = [];
		events.observe((event) => {
			if (event.type === "compaction.updated" && event.channelId === chat.id)
				updates.push(streams.compaction(chat.id)?.runId);
		});
		const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		try {
			await streams.restoreCompactions(engine, new AbortController().signal);
			streams.enqueue({
				type: "compaction_start",
				conversationId: id,
				runId: "expired",
				reason: "threshold",
				blocking: false,
			});
			await streams.drain();
			await expect.poll(() => updates).toEqual(["expired", undefined]);
			expect(streams.activityByRun().has("expired")).toBe(false);
			expect(warning).toHaveBeenCalledWith(expect.stringContaining("compaction"));
		} finally {
			warning.mockRestore();
			events.close();
			await engine.close();
		}
	});

	it.each(["blocking", "manual"] as const)("restores the %s summary ahead of other queued work", async (mode) => {
		const { chat, id } = await history();
		await stop();
		const offline = await TomeDb.open(directory());
		const store = await SqliteConversationStore.open(offline.sqlite, { ownsDb: false });
		const engine = await SqliteDurableEngine.open(offline.sqlite);
		const models = createModels();
		const provider = fauxProvider({ provider: "chat-fixture", models: [{ id: "studio" }] });
		provider.setResponses([
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" }),
		]);
		models.setProvider(provider.provider);
		const runtime = createRuntime({
			models,
			store,
			engine,
			ownsStore: true,
			ownsEngine: true,
			settings: { retry: { baseDelayMs: 60_000, maxDelayMs: 60_000 } },
		});
		const runId = "running-summary";
		const concurrencyKey = `conversation:${id}:compact`;
		try {
			await engine.startRun({
				runId,
				concurrencyKey,
				workflow: CONTEXT_COMPACTION_ID,
				input: {
					conversationId: id,
					reason: mode === "manual" ? "manual" : "threshold",
					blocking: mode === "blocking",
				},
			});
			await expect.poll(async () => (await runtime.taskGraph()).nodes[0]?.status).toBe("suspended");
			await engine.startRun({
				runId: "queued-first",
				concurrencyKey,
				workflow: CONTEXT_COMPACTION_ID,
				input: { conversationId: id, reason: "threshold", blocking: true },
			});
			await expect
				.poll(async () => (await runtime.taskGraph()).nodes.map((node) => node.status))
				.toEqual(["queued", "suspended"]);
		} finally {
			await runtime.close();
			await offline.close();
		}
		const { live } = await start();
		const detail = await live.runtime.getChannelDetail(chat.id);
		expect(detail?.compaction).toMatchObject({ runId, mode });
		if (mode === "blocking")
			await expect(live.runtime.cancelCompaction(chat.id, runId)).rejects.toMatchObject({ status: 409 });
	});

	it("keeps an unrelated blocking summary when an earlier run ends before a live reply is attached", async () => {
		const { live, chat, id } = await history();
		const events = new EventHub();
		const streams = new ChannelStreams(
			live.db,
			events,
			async () => chat,
			async () => {},
		);
		try {
			streams.enqueue({
				type: "compaction_start",
				conversationId: id,
				runId: "new-summary",
				reason: "overflow",
				blocking: true,
			});
			streams.enqueue({
				type: "run_end",
				conversationId: id,
				runId: "previous",
				summary: { runId: "previous", status: "done", turns: 1 },
			});
			await streams.drain();
			expect(streams.compaction(chat.id)).toEqual({ mode: "blocking", runId: "new-summary" });
		} finally {
			events.close();
		}
	});
});
