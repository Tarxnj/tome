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
		expect(await live.db.approvals.list({ channelId: chat.id })).toEqual([]);
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: "other.txt", content: "Review" }, { id: "file-two" })]),
		]);
		await live.runtime.sendMessage(other.id, { content: "Write the second draft." });
		await vi.waitFor(
			async () => expect(await live.db.approvals.list({ channelId: other.id, status: "pending" })).toHaveLength(1),
			{ timeout: 8000 },
		);
		expect((await patch({ approvalMode: "unknown" })).status).toBe(400);
		await patch({ approvalMode: null });
		expect((await live.db.getChannel(chat.id))?.approvalMode).toBeNull();
	});
	it("stores the helper's approval state with the decision even if the host stops before notification", async () => {
		const { live } = await start();
		const agentId = "agent-tome";
		const parent = await live.runtime.createChannel({ agentId });
		const child = await live.runtime.createChannel({ agentId, parentChannelId: parent.id, startedBy: "subagent" });
		const run = await live.db.createSubagent({
			parentChannelId: parent.id,
			childChannelId: child.id,
			parentAgentId: agentId,
			targetAgentId: agentId,
			role: "Researcher",
			task: "Check the files",
			kind: "subagent",
			readOnly: true,
		});
		await stop();
		const offline = await TomeDb.open(directory());
		try {
			const request = (toolCallId: string) =>
				offline.approvals.request({
					runId: "helper",
					channelId: child.id,
					agentId,
					toolCallId,
					toolName: "read",
					args: { path: toolCallId },
					argsHash: toolCallId,
					scope: toolCallId,
					reason: "Inspect the file",
				});
			const first = await request("one");
			const second = await request("two");
			const status = async () => (await offline.getSubagent(run.id))?.status;
			expect(await status()).toBe("waiting_approval");
			await offline.approvals.decide(second.approval.id, "allow_once");
			expect(await status()).toBe("waiting_approval");
			await offline.approvals.decide(first.approval.id, "deny");
			expect(await status()).toBe("running");
			await request("three");
			await offline.approvals.cancelForRun("helper");
			expect(await status()).toBe("running");
			await offline.updateSubagent(run.id, { status: "completed", finishedAt: new Date().toISOString() });
			await request("later");
			expect(await status()).toBe("completed");
		} finally {
			await offline.close();
		}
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
				const item = (await live.db.approvals.list({ channelId: ch.id, status: "pending" }))[0];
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
			await expect(offline.approvals.decide(pending.id, "allow_always")).rejects.toThrow(/audit failure/);
			expect((await offline.approvals.get(pending.id))?.status).toBe("pending");
			expect(await offline.approvals.listRules()).toHaveLength(0);
			await offline.sqlite.exec("DROP TRIGGER fail_audit");
			expect((await offline.approvals.decide(pending.id, "allow_always"))?.transitioned).toBe(true);
			expect((await offline.approvals.decide(pending.id, "deny"))?.transitioned).toBe(false);
			expect(await offline.approvals.listWakes()).toHaveLength(1);
			expect(existsSync(target)).toBe(false);
		} finally {
			await offline.close();
		}
		const reopened = (await start()).live;
		await vi.waitFor(
			async () => {
				expect(readFileSync(target, "utf8")).toBe("Recovered");
				expect(await reopened.db.approvals.listWakes()).toHaveLength(0);
			},
			{ timeout: 8000 },
		);
		expect(await reopened.db.approvals.listRules()).toHaveLength(1);
	});
});
