import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { expect, it } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { waitFor } from "../../../test/host/fixtures/test-server.js";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start, stop } = useChatHost();

it.each([false, true])("stops only the current turn's own helpers, restart %s", async (restart) => {
	const host = await start();
	const { db, runtime } = host.live;
	await db.updateSettings({ askFirst: true });
	const agentId = "agent-tome";
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const folder = expectPresent(await db.getAgent(agentId)).workspaceDir;
	const delegate = (task: string) =>
		fauxAssistantMessage([fauxToolCall("spawn_subagent", { role: "Editor", task, wait: true }, { id: task })]);
	const write = (id: string) => fauxAssistantMessage([fauxToolCall("write", { path: id, content: "Saved" }, { id })]);
	const pending = (id: string) =>
		waitFor(async () => (await db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === id));

	host.faux.setResponses([
		delegate("Outline"),
		fauxAssistantMessage("An outline."),
		fauxAssistantMessage("Ready."),
		write("independent.txt"),
		delegate("Revise"),
		write("owned.txt"),
	]);
	const first = await runtime.sendMessage(parent.id, { content: "Delegate an outline." });
	const previous = await waitFor(async () => {
		if (await runtime.isChannelRunning(parent.id)) return;
		if ((await runtime.taskGraph()).nodes.some((node) => node.runId === first.runId)) return;
		return (await db.listSubagents(parent.id)).find((sub) => sub.status === "completed");
	});
	await runtime.sendMessage(previous.childChannelId, { content: "Save my outline." });
	const independent = await pending("independent.txt");
	const second = await runtime.sendMessage(parent.id, { content: "Delegate a revision." });
	const owned = await pending("owned.txt");

	if (restart) await stop();
	const { live, faux } = restart ? await start() : host;
	const current = expectPresent(second.runId);
	const helpers = await live.db.listActiveSubagents(parent.id);
	const editor = expectPresent(helpers.find((sub) => sub.childChannelId === owned.channelId));
	expect(helpers).toHaveLength(2);
	await live.runtime.stopChannel(parent.id, expectPresent(first.runId));
	expect(await live.runtime.currentRunId(parent.id)).toBe(current);
	await live.runtime.stopChannel(parent.id, current);
	await expect.poll(() => live.runtime.isChannelRunning(parent.id)).toBe(false);
	await expect.poll(async () => (await live.db.getSubagent(editor.id))?.status).toBe("cancelled");
	expect((await live.db.approvals.get(owned.id))?.status).toBe("cancelled");
	expect(existsSync(join(folder, "owned.txt"))).toBe(false);
	expect((await live.db.approvals.get(independent.id))?.status).toBe("pending");
	await live.runtime.stopChannel(parent.id);
	expect(await live.runtime.currentRunId(previous.childChannelId)).toBe(independent.runId);

	if (restart) {
		await live.runtime.stopChannel(previous.childChannelId, independent.runId);
		expect((await live.db.approvals.get(independent.id))?.status).toBe("cancelled");
		await expect.poll(async () => (await live.db.getSubagent(previous.id))?.status).toBe("cancelled");
	} else {
		faux.setResponses([fauxAssistantMessage("Outline saved.")]);
		await live.runtime.decideApproval(independent.id, "allow_once");
		await expect
			.poll(() => live.db.getSubagent(previous.id))
			.toMatchObject({
				status: "completed",
				summary: "Outline saved.",
			});
		expect(readFileSync(join(folder, "independent.txt"), "utf8")).toBe("Saved");
	}
});
