import { expectPresent } from "../../../../../test/expect-present.ts";
import { defineTable } from "@tome/tables";
import { Type } from "typebox";
import { conversationId } from "@tome/agent";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, getCurrentTools } from "@tome/ai";
import type { ApprovalRequest, ChannelDetail, ChannelSummary, SubagentRunSummary } from "@tome/shared";
import { assert, expect, it } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

import { startServer, openEventsWs, waitFor, cleanups } from "../../../test/host/fixtures/test-server.js";
it("includes old pending approvals after newer subagent history fills both lists", async () => {
	const { server } = await startServer();
	const agentId = "agent-tome";
	const parent = await server.runtime.createChannel({ agentId });
	const child = await server.runtime.createChannel({ agentId, parentChannelId: parent.id, startedBy: "subagent" });
	const input = {
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		role: "Review",
		task: "Check details",
		kind: "subagent" as const,
		readOnly: true,
	};
	const first = await server.db.createSubagent(input);
	await server.db.updateSubagent(first.id, { status: "waiting_approval" });
	await server.db.sqlite.run("UPDATE tome_app_subagents SET created_at = ? WHERE id = ?", "2000-01-01", first.id);
	for (let i = 0; i < 101; i++) {
		const recent = await server.db.createSubagent(input);
		await server.db.updateSubagent(recent.id, { status: "completed" });
	}
	const detail = await server.runtime.getChannelDetail(parent.id);
	const response = await fetch(`${server.url}/api/bootstrap`, { headers: { "x-tome-token": server.token } });
	expect(await response.json()).toMatchObject({ activeSubagents: [{ id: first.id }] });
	expect(detail?.subagents.map((s) => s.id)).toContain(first.id);
	const history = await fetch(`${server.url}/api/subagents`, { headers: { "x-tome-token": server.token } });
	expect(history.status).toBe(200);
	const recent: SubagentRunSummary[] = await history.json();
	expect(recent).toHaveLength(100);
	expect(recent.every((s) => s.status === "completed")).toBe(true);
});

it("keeps a chat busy while its background child waits for approval", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: true });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const respond = (context: { messages: readonly { role: string; content?: unknown }[] }) => {
		const messages = context.messages;
		const leaf = messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("Leaf task"));
		if (leaf && !messages.some((m) => m.role === "toolResult"))
			return fauxAssistantMessage([
				fauxToolCall("write", { path: "owned.txt", content: "done" }, { id: "leaf-write" }),
			]);
		return fauxAssistantMessage([fauxText(leaf ? "Child complete" : "Parent answer")]);
	};
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("spawn_subagent", { role: "Worker", task: "Leaf task", wait: false }, { id: "background" }),
		]),
		respond,
		respond,
		respond,
	]);
	await server.runtime.sendMessage(chat.id, { content: "Delegate this job." });
	const pending = await waitFor(async () =>
		(await server.db.approvals.list({ status: "pending" })).find((x) => x.toolCallId === "leaf-write"),
	);
	await waitFor(async () =>
		(await server.runtime.getChannelDetail(chat.id))?.messages.find((m) => m.content === "Parent answer"),
	);
	const waiting = await server.runtime.getChannelDetail(chat.id);
	expect(waiting?.channel.busy).toBe(true);
	expect(waiting?.messages.filter((message) => message.content === "Parent answer")).toHaveLength(1);
	expect(waiting?.streaming.text).toBe("");
	const owner = await server.runtime.store.getActiveRun(conversationId(chat.runtimeConversationId));
	expect(owner).toBeDefined();
	const [child] = (await server.runtime.store.listOwnedConversations(expectPresent(owner).runId)).items;
	const delegation = expectPresent((await server.db.listSubagents(chat.id))[0]);
	const channel = await server.db.getChannel(delegation.childChannelId);
	expect(child?.id).toBe(channel?.runtimeConversationId);
	const reviews = defineTable("helpdesk.review", Type.Object({ channelId: Type.String() }));
	await server.runtime.store.transaction(async (tx) => {
		await reviews.put(tx.store, delegation.id, { channelId: delegation.childChannelId });
		await tx.store.putState(expectPresent(child).id, "helpdesk.status", "in review");
	});
	expect(await reviews.get(server.runtime.store, delegation.id)).toEqual({ channelId: delegation.childChannelId });
	await server.runtime.decideApproval(pending.id, "allow_once");
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	expect((await server.db.listSubagents(chat.id))[0]?.status).toBe("completed");
	const requests: string[] = [];
	const inspect = (ctx: { messages: readonly unknown[] }) => {
		requests.push(JSON.stringify(ctx.messages));
		return fauxAssistantMessage("Noted.");
	};
	faux.setResponses([inspect, inspect]);
	for (const content of ["What changed?", "Anything else?"]) {
		await server.runtime.sendMessage(chat.id, { content });
		await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	}
	expect(requests[0]).toContain("Child complete");
	expect(requests[1]).not.toContain("Child complete");
});
it("restores a foreground delegation after host restart with one child and one approval", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: true });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall(
				"spawn_subagent",
				{ role: "Worker", task: "Save the draft", wait: true },
				{ id: "restart-worker" },
			),
		]),
		fauxAssistantMessage([
			fauxToolCall("write", { path: "after-restart.txt", content: "ready" }, { id: "write-draft" }),
		]),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Delegate a file update." });
	const pending = await waitFor(async () =>
		(await server.db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === "write-draft"),
	);
	const earlier = await server.db.listSubagents(chat.id);
	expect(earlier).toHaveLength(1);
	const dir = server.db.dataDir;
	await server.close();
	const reopened = await createTomeServer({ dataDir: dir, port: 0, webDistDir: null, useLock: false });
	cleanups.push(() => reopened.close());
	const provider = fauxProvider({ provider: "faux-a2a", models: [{ id: "faux-1", name: "Faux 1" }] });
	provider.setResponses([
		fauxAssistantMessage([fauxText("Draft saved.")]),
		fauxAssistantMessage([fauxText("Delegation completed.")]),
	]);
	reopened.auth.models.setProvider(provider.provider);
	expect((await reopened.db.approvals.list({ status: "pending" })).map((a) => a.id)).toEqual([pending.id]);
	await reopened.runtime.decideApproval(pending.id, "allow_once");
	await waitFor(async () =>
		(await reopened.runtime.getChannelDetail(chat.id))?.messages.find((m) => m.content === "Delegation completed."),
	);
	expect((await reopened.db.listSubagents(chat.id)).map((s) => [s.id, s.status])).toEqual([
		[expectPresent(earlier[0]).id, "completed"],
	]);
});
it("enforces read-only subagent boundaries, approval-gated privilege delegation, and conversation forking", async () => {
	const { server, faux, api } = await startServer();
	const { ws, events } = await openEventsWs(server);
	cleanups.push(async () => ws.close());

	const parent = expectPresent(await server.db.getAgent("agent-tome"));
	await server.db.updateAgent(parent.id, { enabledTools: parent.enabledTools.filter((name) => name !== "codemode") });
	await server.db.createProject({ name: "Security Reviewer", title: "Auditor", toolPolicy: "auto_approve" });

	let childMenu: string[] = [];
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall(
				"spawn_subagent",
				{ role: "Code Reader", task: "Try writing a file and executing a command", readOnly: true },
				{ id: "c-sub" },
			),
		]),
		(context) => {
			childMenu = getCurrentTools(context.messages).map((tool) => tool.name);
			return fauxAssistantMessage([
				fauxToolCall("write", { path: "blocked.txt", content: "nope" }, { id: "c-sub-write" }),
				fauxToolCall("bash", { command: "echo blocked" }, { id: "c-sub-shell" }),
			]);
		},
		fauxAssistantMessage([fauxText("Write and command execution were blocked in read-only mode as expected.")]),
		fauxAssistantMessage([
			fauxToolCall(
				"delegate_to_agent",
				{ agent: "Security Reviewer", task: "Confirm audit status" },
				{ id: "c-del" },
			),
		]),
		fauxAssistantMessage([fauxText("Audit passed with zero findings.")]),
		fauxAssistantMessage([fauxText("Both delegated tasks completed cleanly.")]),
	]);

	const created = await api<{ channel: ChannelSummary }>("/api/channels", {
		method: "POST",
		body: JSON.stringify({
			agentId: "agent-tome",
			message: "Run a read-only subagent and delegate to Security Reviewer",
		}),
	});
	expect(created.status).toBe(201);
	const parentChannelId = created.data.channel.id;

	const delApprovalEvent = await waitFor(() =>
		events.find((e) => e.type === "approval.pending" && e.approval.toolCallId === "c-del"),
	);
	assert(delApprovalEvent.type === "approval.pending");
	const delApproval = delApprovalEvent.approval;
	expect(delApproval.toolName).toBe("delegate_to_agent");

	const approveRes = await api<ApprovalRequest>(`/api/approvals/${delApproval.id}/decide`, {
		method: "POST",
		body: JSON.stringify({ decision: "allow_once" }),
	});
	expect(approveRes.status).toBe(200);

	await waitFor(() => events.find((e) => e.type === "stream.end" && e.channelId === parentChannelId));

	const detail = await api<ChannelDetail>(`/api/channels/${parentChannelId}`);
	expect(detail.status).toBe(200);
	expect(detail.data.subagents.length).toBe(2);
	expect(detail.data.subagents.every((s) => s.status === "completed")).toBe(true);
	const readOnlySub = expectPresent(detail.data.subagents.find((s) => s.kind === "subagent"));
	expect(readOnlySub.readOnly).toBe(true);

	const subDetail = await api<ChannelDetail>(`/api/channels/${readOnlySub.childChannelId}`);
	const subTools = subDetail.data.messages.flatMap((m) => m.toolCalls ?? []);
	expect(subTools.find((t) => t.id === "c-sub-write")?.isError).toBe(true);
	expect(childMenu).toContain("read");
	expect(childMenu).not.toContain("write");
	expect(subTools.find((t) => t.id === "c-sub-shell")?.isError).toBe(true);
	expect(childMenu).not.toContain("bash");
	const agent = await server.db.getAgent("agent-tome");
	expect(existsSync(join(expectPresent(agent).workspaceDir, "blocked.txt"))).toBe(false);

	const forked = await api<ChannelSummary>(`/api/channels/${parentChannelId}/fork`, {
		method: "POST",
		body: JSON.stringify({}),
	});
	expect(forked.status).toBe(201);
	expect(forked.data.parentChannelId).toBe(parentChannelId);
	expect(forked.data.lastMessage).toBeTruthy();
	const forkedDetail = await api<ChannelDetail>(`/api/channels/${forked.data.id}`);
	expect(forkedDetail.data.messages.length).toBeGreaterThanOrEqual(2);

	const badFork = await api(`/api/channels/${parentChannelId}/fork`, {
		method: "POST",
		body: JSON.stringify({ atEntryId: 999999 }),
	});
	expect(badFork.status).toBe(400);

	const listSubs = await api<SubagentRunSummary[]>(`/api/subagents?channelId=${parentChannelId}`);
	expect(listSubs.status).toBe(200);
	expect(listSubs.data.length).toBe(2);
});

it("allows a sibling to steer a busy writer and wait without starting a second assignment", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: true });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const call = (tool: string, args: Parameters<typeof fauxToolCall>[1], id: string) =>
		fauxAssistantMessage([fauxToolCall(tool, args, { id })]);
	const respond = (ctx: { messages: readonly { role: string; content?: unknown }[] }) => {
		const text = JSON.stringify(ctx.messages.filter((m) => m.role === "user"));
		const results = ctx.messages.filter((m) => m.role === "toolResult");
		if (text.includes("Write the first file"))
			return results.length
				? fauxAssistantMessage("File 721 ready")
				: call("write", { path: "test-file.txt", content: "721" }, "wait-write");
		if (text.includes("Wait for the writer")) {
			if (!results.length)
				return call(
					"message_subagent",
					{ action: "send", name: "writer", message: "Wait for a response", wait: true },
					"busy-send",
				);
			if (results.length === 1)
				return call(
					"message_subagent",
					{ action: "send", name: "writer", message: "Report the file number", wait: false },
					"steer-writer",
				);
			if (results.length === 2) return call("message_subagent", { action: "wait", name: "writer" }, "wait-reply");
			return fauxAssistantMessage(
				JSON.stringify(results).includes("File 721 ready") ? "Saw file 721" : "Did not see reply",
			);
		}
		if (results.length === 0)
			return call(
				"spawn_subagent",
				{ name: "writer", role: "writer", task: "Write the first file", wait: false },
				"launch-writer",
			);
		if (results.length === 1)
			return call(
				"spawn_subagent",
				{ name: "reader", role: "reader", task: "Wait for the writer", tools: ["message_subagent"] },
				"launch-reader",
			);
		return fauxAssistantMessage("Done.");
	};
	faux.setResponses(Array(12).fill(respond));
	await server.runtime.sendMessage(chat.id, { content: "delegate" });
	const request = await waitFor(async () =>
		(await server.db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === "wait-write"),
	);
	const reader = await waitFor(async () => (await server.db.listSubagents(chat.id)).find((r) => r.role === "reader"));
	for (const callId of ["busy-send", "steer-writer", "wait-reply"]) {
		const waiting = await waitFor(async () =>
			(await server.db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === callId),
		);
		await server.runtime.decideApproval(waiting.id, "allow_once");
	}
	const child = expectPresent(await server.db.getChannel(reader.childChannelId));
	const active = await server.runtime.store.getActiveRun(conversationId(child.runtimeConversationId));
	await waitFor(
		async () =>
			(await server.db.sqlite.get(
				"SELECT 1 FROM tome_engine_waiters WHERE waiter_run_id = ?",
				expectPresent(active).runId,
			)) || undefined,
	);
	const steer = [
		{ channelId: request.channelId, delivery: "steer", status: "queued", content: "Report the file number" },
	];
	for (const id of [chat.id, request.channelId]) {
		expect((await server.runtime.getChannelDetail(id))?.messageQueue).toMatchObject(steer);
	}
	expect(await server.runtime.getChannelDetail(child.id)).not.toHaveProperty("messageQueue");
	await server.runtime.decideApproval(request.id, "allow_once");
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	expect(await server.runtime.getChannelDetail(chat.id)).not.toHaveProperty("messageQueue");
	const calls = expectPresent(await server.runtime.getChannelDetail(child.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	expect(calls.find((c) => c.id === "busy-send")).toMatchObject({
		isError: true,
		result: expect.stringContaining("busy"),
	});
	expect(calls.find((c) => c.id === "steer-writer")?.result).toContain("Sent.");
	expect((await server.db.getSubagent(reader.id))?.summary).toBe("Saw file 721");
});

it("stopping a parent cancels the helper, its pending write and its approval", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: true });
	const agentId = "agent-tome";
	const parent = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("spawn_subagent", { role: "Editor", task: "Save draft", wait: true }, { id: "delegate" }),
		]),
		fauxAssistantMessage([
			fauxToolCall("write", { path: "never.txt", content: "cancelled" }, { id: "pending-edit" }),
		]),
	]);
	await server.runtime.sendMessage(parent.id, { content: "Delegate one edit." });
	const pending = await waitFor(async () =>
		(await server.db.approvals.list({ status: "pending" })).find((item) => item.toolCallId === "pending-edit"),
	);
	const [helper] = await server.db.listActiveSubagents(parent.id);
	expect(helper?.childChannelId).toBe(pending.channelId);
	await server.runtime.stopChannel(parent.id);
	await expect.poll(async () => (await server.db.listSubagents(parent.id))[0]?.status).toBe("cancelled");
	expect(await server.db.approvals.list({ status: "pending" })).toEqual([]);
	expect(await server.db.listActiveSubagents(parent.id)).toEqual([]);
	await expect.poll(() => server.runtime.isChannelRunning(parent.id)).toBe(false);
	const agent = await server.db.getAgent(agentId);
	assert(agent);
	expect(existsSync(join(agent.workspaceDir, "never.txt"))).toBe(false);
});

it("marks a helper that never started as failed when the parent is gone on restart", async () => {
	const { server } = await startServer();
	const agentId = "agent-tome";
	const parent = await server.runtime.createChannel({ agentId });
	const child = await server.runtime.createChannel({ agentId, parentChannelId: parent.id, startedBy: "subagent" });
	const helper = await server.db.createSubagent({
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		role: "Editor",
		task: "Save draft",
		kind: "subagent",
		readOnly: true,
	});
	const dataDir = server.db.dataDir;
	await server.close();
	const reopened = await createTomeServer({ dataDir, port: 0, webDistDir: null, useLock: false });
	cleanups.push(() => reopened.close());
	expect(await reopened.db.getSubagent(helper.id)).toMatchObject({
		status: "failed",
		error: expect.stringMatching(/stopped before/),
		finishedAt: expect.any(String),
	});
	expect(await reopened.db.listActiveSubagents(parent.id)).toEqual([]);
});
