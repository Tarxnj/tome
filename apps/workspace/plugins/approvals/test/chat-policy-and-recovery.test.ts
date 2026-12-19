import { expectPresent } from "../../../../../test/expect-present.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { TomeDb } from "../../../src/storage/database.js";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("chat policy and recovery", () => {
	const { start, stop, directory } = useChatHost();
	it("applies approval changes to one chat and keeps concurrent changes to the model and policy", async () => {
		const { live, faux, call } = await start();
		await live.db.updateSettings({ askFirst: true });
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const other = await live.runtime.createChannel({ agentId: "agent-tome" });
		const patch = (value: unknown) =>
			call(`/api/channels/${chat.id}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(value),
			});
		await Promise.all([patch({ approvalMode: "auto_approve" }), patch({ thinkingLevel: "high" })]);
		expect(await live.db.getChannel(chat.id)).toMatchObject({ approvalMode: "auto_approve", thinkingLevel: "high" });
		expect((await live.db.getChannel(other.id))?.approvalMode).toBeNull();
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: "draft.txt", content: "Draft" }, { id: "file-one" })]),
			fauxAssistantMessage([fauxText("Draft saved.")]),
		]);
		await live.runtime.sendMessage(chat.id, { content: "Save the draft." });
		await vi.waitFor(
			async () =>
				expect(
					(await live.runtime.getChannelDetail(chat.id))?.messages.some((m) => m.content === "Draft saved."),
				).toBe(true),
			{ timeout: 8000 },
		);
		expect(await live.db.listApprovals({ channelId: chat.id })).toEqual([]);
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: "other.txt", content: "Review" }, { id: "file-two" })]),
		]);
		await live.runtime.sendMessage(other.id, { content: "Write the second draft." });
		await vi.waitFor(
			async () => expect(await live.db.listApprovals({ channelId: other.id, status: "pending" })).toHaveLength(1),
			{ timeout: 8000 },
		);
		expect((await patch({ approvalMode: "unknown" })).status).toBe(400);
		await patch({ approvalMode: null });
		expect((await live.db.getChannel(chat.id))?.approvalMode).toBeNull();
	});
	it("recovers a decision committed just before shutdown and rolls back a failed audit write", async () => {
		const { live, faux } = await start();
		await live.db.updateSettings({ askFirst: true });
		const ch = await live.runtime.createChannel({ agentId: "agent-tome" });
		const agent = await live.db.getAgent("agent-tome");
		const target = join(expectPresent(agent).workspaceDir, "after-reopen.txt");
		faux.setResponses([
			fauxAssistantMessage([
				fauxToolCall("write", { path: "after-reopen.txt", content: "Recovered" }, { id: "resume-file" }),
			]),
		]);
		await live.runtime.sendMessage(ch.id, { content: "Record a note." });
		const pending = await vi.waitFor(
			async () => {
				const item = (await live.db.listApprovals({ channelId: ch.id, status: "pending" }))[0];
				expect(item).toBeDefined();
				return expectPresent(item);
			},
			{ timeout: 8000 },
		);
		await stop();
		const offline = await TomeDb.open(directory());
		try {
			await offline.sqlite.exec(
				"CREATE TEMP TRIGGER fail_audit BEFORE INSERT ON tome_app_audit_events BEGIN SELECT RAISE(ABORT,'injected audit failure'); END;",
			);
			await expect(offline.decideApproval(pending.id, "allow_always")).rejects.toThrow(/audit failure/);
			expect((await offline.getApproval(pending.id))?.status).toBe("pending");
			expect(await offline.listApprovalRules()).toHaveLength(0);
			await offline.sqlite.exec("DROP TRIGGER fail_audit");
			expect((await offline.decideApproval(pending.id, "allow_always"))?.transitioned).toBe(true);
			expect((await offline.decideApproval(pending.id, "deny"))?.transitioned).toBe(false);
			expect(await offline.listApprovalWakes()).toHaveLength(1);
			expect(existsSync(target)).toBe(false);
		} finally {
			await offline.close();
		}
		const reopened = (await start()).live;
		await vi.waitFor(() => expect(existsSync(target)).toBe(true), { timeout: 8000 });
		expect(readFileSync(target, "utf8")).toBe("Recovered");
		expect(await reopened.db.listApprovalWakes()).toHaveLength(0);
		expect(await reopened.db.listApprovalRules()).toHaveLength(1);
	});
});
