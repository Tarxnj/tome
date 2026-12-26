import { configureAgent, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxText, fauxThinking } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { latestReply } from "../latest-reply.js";
import { runCli } from "../../../cli.js";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("summary visibility", () => {
	const { start } = useChatHost();
	const origin = "https://friends.test";
	async function fixture() {
		const { live, faux, call } = await start({ phone: { origin, port: 0, sharing: true } });
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		await configureAgent(live.runtime.store, conversationId(chat.runtimeConversationId), {
			compaction: { keepRecentTokens: 1, backgroundTokens: 0 },
		});
		faux.setResponses([
			fauxAssistantMessage("Unfinished.", {
				stopReason: "error",
				errorMessage: "429 rate limit exceeded. Private diagnostic.",
			}),
			fauxAssistantMessage([fauxThinking("Private thought."), fauxText("Final reply.")]),
			fauxAssistantMessage("Private summary."),
		]);
		await live.runtime.sendMessage(chat.id, { content: "Continue." });
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		await expect(live.runtime.compactChannel(chat.id, "Private instructions.")).resolves.toMatchObject({
			status: "compacted",
		});
		const detail = await live.runtime.getChannelDetail(chat.id);
		expect(detail?.messages.at(-1)).toMatchObject({ isCompaction: true, content: "Private summary." });
		expect(detail?.messages.some((message) => message.errorMessage?.includes("Private diagnostic."))).toBe(true);
		expect(detail?.messages.some((message) => message.thinking === "Private thought.")).toBe(true);
		return { live, chat, call };
	}
	it("returns the last assistant reply from wait after a manual summary", async () => {
		const { live, chat } = await fixture();
		const before = process.exitCode;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runCli(["wait", chat.id, "--json", "--port", String(live.port)]);
			expect(JSON.parse(log.mock.calls.at(-1)?.[0])).toEqual({
				channelId: chat.id,
				status: "done",
				content: "Final reply.",
			});
		} finally {
			log.mockRestore();
			process.exitCode = before;
		}
	});
	it("keeps summaries, failed drafts, diagnostics and thinking out of guest history", async () => {
		const { live, chat, call } = await fixture();
		const path = `/api/channels/${chat.id}/sharing`;
		const response = await call(path, { method: "POST", body: JSON.stringify({ role: "viewer", name: "Maya" }) });
		const link = new URL((await response.json()).url);
		const id = link.pathname.split("/").at(-1);
		expect(
			(
				await call(`${path}/members/${id}`, {
					method: "PATCH",
					body: JSON.stringify({ role: "viewer", history: "answers", control: "status" }),
				})
			).ok,
		).toBe(true);
		const base = `http://127.0.0.1:${live.phonePort}/api`;
		const joined = await fetch(`${base}${link.pathname}/join`, {
			method: "POST",
			headers: { origin },
			body: JSON.stringify({ token: link.hash.slice(1) }),
		});
		const headers = { origin, cookie: joined.headers.get("set-cookie")?.split(";")[0] ?? "" };
		const guest = await (await fetch(base + link.pathname, { headers })).json();
		expect(guest.work).toEqual({ active: false, canStop: false });
		expect(guest.messages).toEqual([{ id: expect.any(String), role: "assistant", content: "Final reply." }]);
		expect(JSON.stringify(guest)).not.toContain("Private");
		expect((await fetch(`${base}/activity/tasks`, { headers })).status).toBe(401);
	});
});

it("does not fall back to an older answer after a failed or unanswered request", () => {
	const answer = { id: "answer", role: "assistant", content: "Earlier reply.", createdAt: "now" } as const;
	const summary = { ...answer, id: "summary", isCompaction: true };
	const partial = { ...answer, id: "partial", content: "Unfinished." };
	expect(latestReply([summary])).toBeUndefined();
	expect(latestReply([answer, { ...partial, role: "user" }, summary])).toBeUndefined();
	expect(latestReply([answer, { ...partial, stopReason: "toolUse" }, summary])).toBeUndefined();
	expect(latestReply([answer, { ...partial, stopReason: "error" }, summary])).toEqual({ status: "error" });
	expect(latestReply([answer, { ...partial, stopReason: "aborted" }, summary])).toEqual({ status: "aborted" });
});
