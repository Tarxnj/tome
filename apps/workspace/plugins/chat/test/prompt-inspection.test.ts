import { describePrompt, conversationId } from "@tome/agent";
import { savePrompt } from "../server/prompt-history.js";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("saved prompt inspection", () => {
	const { start, stop, currentCapabilities } = useChatHost();
	it("shows saved sections, their sizes and the exact active tool schema without exposing credentials", async () => {
		const host = await start();
		await host.live.db.updateAgent("agent-tome", {
			enabledTools: ["read"],
			instructions: "Read the first chapter. API_KEY=synthetic-private-value-123456",
		});
		const chat = await host.live.runtime.createChannel({ agentId: "agent-tome" });
		await currentCapabilities(host, chat.id);
		await host.live.db.updateAgent("agent-tome", { enabledTools: [], instructions: "A later instruction." });
		const response = await host.call(`/api/channels/${chat.id}/instructions`);
		expect(response.status).toBe(200);
		const saved = await response.json();
		expect(saved.sections).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					key: "tome-agent-instructions",
					text: expect.stringContaining("Read the first chapter."),
					bytes: expect.any(Number),
					tokens: expect.any(Number),
					redacted: true,
				}),
			]),
		);
		expect(saved.tools.map((tool: { name: string }) => tool.name)).toEqual(["read"]);
		expect(JSON.parse(saved.tools[0].declaration)).toMatchObject({ name: "read", parameters: { type: "object" } });
		expect(saved.extensions).toEqual(expect.arrayContaining([expect.objectContaining({ name: "tome-files" })]));
		expect(saved.request).toMatchObject({ provider: "chat-fixture", modelId: "studio" });
		expect(saved.requests).toHaveLength(1);
		expect(JSON.stringify(saved)).not.toMatch(/synthetic-private-value|A later instruction/);
		const other = await host.live.runtime.createChannel({ agentId: "agent-tome" });
		expect((await host.call(`/api/channels/${other.id}/instructions?request=${saved.request.id}`)).status).toBe(404);
		for (const query of ["before=0", "request=9007199254740992", "request=1e5", "request=1.1"]) {
			expect((await host.call(`/api/channels/${chat.id}/instructions?${query}`)).status).toBe(400);
		}
		await stop();
		const restarted = await start();
		expect(await (await restarted.call(`/api/channels/${chat.id}/instructions`)).json()).toEqual(saved);
	});
	it("keeps the chat working if recording fails and saves the next request without orphaning a snapshot", async () => {
		const host = await start();
		const { runtime, db } = host.live;
		const chat = await runtime.createChannel({ agentId: "agent-tome" });
		await db.sqlite.exec(
			"CREATE TRIGGER reject_request BEFORE INSERT ON tome_app_prompt_requests BEGIN SELECT RAISE(ABORT,'unavailable'); END",
		);
		const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		try {
			await currentCapabilities(host, chat.id);
			expect(warning).toHaveBeenCalledWith("The recorded prompt is unavailable for this request.");
			expect(await db.sqlite.get("SELECT count(*) AS bodies FROM tome_app_prompt_snapshots")).toEqual({ bodies: 0 });
		} finally {
			warning.mockRestore();
			await db.sqlite.exec("DROP TRIGGER reject_request");
		}
		await currentCapabilities(host, chat.id);
		const saved = await (await host.call(`/api/channels/${chat.id}/instructions`)).json();
		expect(saved.requests).toHaveLength(1);
	});
	it("paginates private requests, skips duplicate attempts and discards snapshots no longer in use", async () => {
		const host = await start();
		const { runtime, db } = host.live;
		const chat = await runtime.createChannel({ agentId: "agent-tome" });
		const url = `/api/channels/${chat.id}/instructions`;
		const composition = describePrompt([{ role: "system", timestamp: 0, content: "Same." }]);
		async function record(i: number) {
			await savePrompt(db.sqlite, {
				conversationId: conversationId(chat.runtimeConversationId),
				at: i,
				attempt: 1,
				provider: "sample",
				modelId: "model",
				thinkingLevel: "off",
				stepKey: "one",
				runId: `run${i}`,
				composition: i ? composition : describePrompt([]),
			});
		}
		const counts = () =>
			db.sqlite.get(
				"SELECT (SELECT count(*) FROM tome_app_prompt_snapshots) AS bodies,(SELECT count(*) FROM tome_app_prompt_requests) AS requests",
			);
		await record(0);
		await record(1);
		await record(1);
		expect(await counts()).toEqual({ bodies: 2, requests: 2 });
		const stale = (await (await host.call(url)).json()).requests.at(-1).id;
		for (let i = 2; i <= 256; i++) await record(i);
		expect(await counts()).toEqual({ bodies: 1, requests: 256 });
		expect((await host.call(`${url}?request=${stale}`)).status).toBe(404);
		const first = await (await host.call(url)).json();
		expect(first.requests).toHaveLength(50);
		const after = await (await host.call(`${url}?before=${first.next}`)).json();
		expect(after.request.at).toBe(206);
		expect((await host.call(`${url}?before=1`)).status).toBe(404);
		expect(after.prompt).toBe("Same.");
		await db.deleteChannel(chat.id);
		expect(await counts()).toEqual({ bodies: 0, requests: 0 });
		await record(257);
		expect(await counts()).toEqual({ bodies: 0, requests: 0 });
	});
});
