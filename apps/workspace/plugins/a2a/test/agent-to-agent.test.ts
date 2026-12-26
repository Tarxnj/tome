import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@tome/ai";
import type { A2aPeerConfig, ChannelSummary } from "@tome/shared";
import { expect, it, vi } from "vitest";

import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
it("delegates an approved task to a second host and returns a file read in that host's workspace", async () => {
	const sender = await startServer();
	const peerToken = "fixture-peer-token-for-the-receiver-host";
	vi.stubEnv("TOME_A2A_TOKEN", peerToken);
	const receiver = await startServer(true).finally(() => vi.unstubAllEnvs());
	const admin = await fetch(`${receiver.server.url}/api/bootstrap`, {
		headers: { Authorization: `Bearer ${peerToken}` },
	});
	expect(admin.status).toBe(401);
	const phone = `http://127.0.0.1:${receiver.server.phonePort}`;
	const card = `${phone}/.well-known/agent-card.json`;
	const headers = { authorization: `Bearer ${peerToken}` };
	expect((await fetch(card)).status).toBe(401);
	expect((await fetch(`${phone}/api/bootstrap`, { headers })).status).toBe(401);
	const discovery = await fetch(card, { headers });
	expect(await discovery.json()).toMatchObject({
		supportedInterfaces: [{ url: "https://receiver.example/api/a2a" }],
	});
	const rpc = {
		method: "POST",
		body: JSON.stringify({ jsonrpc: "2.0", id: "query", method: "GetTask", params: { id: "no-task" } }),
	};
	expect((await fetch(`${phone}/api/a2a`, rpc)).status).toBe(401);
	expect((await fetch(`${phone}/api/a2a`, { ...rpc, headers })).status).toBe(200);
	const agentId = "agent-tome";
	const local = await sender.server.db.updateAgent(agentId, { enabledTools: ["a2a_call_agent"] });
	const remote = await receiver.server.db.updateAgent(agentId, { enabledTools: ["read"], a2aExposed: true });
	if (!local || !remote) throw new Error("Both hosts require an agent");
	writeFileSync(join(local.workspaceDir, "project.txt"), "Sender project");
	writeFileSync(join(remote.workspaceDir, "project.txt"), "Receiver project");
	const peer = await sender.api<A2aPeerConfig>("/api/a2a/peers", {
		method: "POST",
		body: JSON.stringify({ name: "Studio", url: receiver.server.url, authToken: peerToken }),
	});
	expect(peer.data.status).toBe("connected");
	receiver.faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "project.txt" }, { id: "read-project" })]),
		(ctx) => {
			const result = ctx.messages.find((msg) => msg.role === "toolResult" && msg.toolCallId === "read-project");
			return fauxAssistantMessage(
				result?.role === "toolResult"
					? result.content
							.filter((c) => c.type === "text")
							.map((c) => c.text)
							.join("")
					: "Missing file result",
			);
		},
	]);
	sender.faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("a2a_call_agent", { peer: "Studio", task: "Read project.txt" }, { id: "send-to-studio" }),
		]),
		fauxAssistantMessage("Delegation finished."),
	]);
	const chat = await sender.server.runtime.createChannel({ agentId });
	await sender.server.runtime.sendMessage(chat.id, { content: "Look up the project on Studio." });
	const request = await waitFor(async () =>
		(await sender.server.db.approvals.list({ status: "pending" })).find((p) => p.toolCallId === "send-to-studio"),
	);
	expect((await receiver.server.runtime.listChannels()).filter((ch) => ch.startedBy === "a2a")).toHaveLength(0);
	await sender.server.runtime.decideApproval(request.id, "allow_once");
	const call = await waitFor(async () =>
		(await sender.server.runtime.getChannelDetail(chat.id))?.messages
			.flatMap((m) => m.toolCalls ?? [])
			.find((c) => c.id === "send-to-studio" && c.result),
	);
	expect(call.result).toContain("Receiver project");
	expect(call.result).not.toContain("Sender project");
	const remoteChats = (await receiver.server.runtime.listChannels()).filter((ch) => ch.startedBy === "a2a");
	expect(remoteChats).toHaveLength(1);
	expect(call.details).toMatchObject({ peer: "Studio", state: "completed", taskId: remoteChats[0]?.id });
	await receiver.server.db.updateAgent(agentId, { enabledTools: ["write"], toolPolicy: "ask_destructive" });
	receiver.faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "note.txt", content: "Draft" }, { id: "remote-draft" })]),
	]);
	const route = `/api/a2a/peers/${peer.data.id}/tasks`;
	const peerRequest = (body: unknown) =>
		sender.api<{ state: string; taskId: string }>(route, { method: "POST", body: JSON.stringify(body) });
	expect((await peerRequest({ action: "send", task: " " })).status).toBe(400);
	const waiting = (await peerRequest({ action: "send", task: "Save a draft." })).data;
	expect(waiting.state).toBe("input-required");
	expect(waiting.taskId).toBeTruthy();
	expect(await receiver.server.db.approvals.list({ status: "pending", channelId: waiting.taskId })).toHaveLength(1);
	expect(existsSync(join(remote.workspaceDir, "note.txt"))).toBe(false);
	const status = (await peerRequest({ action: "status", taskId: waiting.taskId })).data;
	expect(status).toMatchObject({ state: "input-required", activity: [{ name: "write", status: "waiting_approval" }] });
	expect(JSON.stringify(status)).not.toMatch(/note\.txt|Draft|arguments|pendingApprovalIds/);
	expect((await peerRequest({ action: "cancel", taskId: waiting.taskId })).data.state).toBe("canceled");
	expect((await peerRequest({ action: "status", taskId: waiting.taskId })).data.state).toBe("canceled");
	expect(existsSync(join(remote.workspaceDir, "note.txt"))).toBe(false);
	await sender.server.a2a.updatePeer(peer.data.id, { enabled: false });
	expect((await peerRequest({ action: "send", task: "New request" })).status).toBe(409);
});
it("rejects oversized batches before dispatching any request", async () => {
	const { server, api } = await startServer();
	const calls = vi.spyOn(server.db, "listAgents");
	const batch = Array.from({ length: 21 }, (_, id) => ({ jsonrpc: "2.0", id, method: "agents/list" }));
	try {
		const rejected = await api("/api/a2a", { method: "POST", body: JSON.stringify(batch) });
		expect(rejected.data).toMatchObject({
			id: null,
			error: { code: -32600, message: expect.stringContaining("20") },
		});
		expect(calls).not.toHaveBeenCalledWith(false);
		const accepted = await api<{ id: number }[]>("/api/a2a", {
			method: "POST",
			body: JSON.stringify(batch.slice(0, 20)),
		});
		expect(accepted.data.map((entry) => entry.id)).toEqual(batch.slice(0, 20).map((entry) => entry.id));
		expect(calls.mock.calls.filter(([hidden]) => hidden === false)).toHaveLength(20);
	} finally {
		calls.mockRestore();
	}
});

it("serves A2A Agent Card, handles strict JSON-RPC 2.0, task isolation, cancel state, and Bearer callPeer", async () => {
	const { server, faux, api } = await startServer();

	const cardRes = await fetch(`${server.url}/.well-known/agent.json`);
	expect(cardRes.status).toBe(200);
	expect(await cardRes.json()).toMatchObject({
		name: "Agent",
		url: expect.stringContaining("/api/a2a"),
		authentication: { schemes: expect.arrayContaining(["Bearer"]) },
		agents: expect.arrayContaining([expect.objectContaining({ id: "agent-tome" })]),
	});

	const badJsonRes = await fetch(`${server.url}/api/a2a`, {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${server.token}` },
		body: "{invalid-json",
	});
	expect(await badJsonRes.json()).toMatchObject({ error: { code: -32700 } });

	const badReq = await api<{ error: { code: number } }>("/api/a2a", {
		method: "POST",
		body: JSON.stringify({ method: "agents/list" }),
	});
	expect(badReq.data.error.code).toBe(-32600);

	const badParams = await api<{ error: { code: number } }>("/api/a2a", {
		method: "POST",
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "agents/list", params: [1, 2] }),
	});
	expect(badParams.data.error.code).toBe(-32602);

	const privateChat = await api<{ channel: ChannelSummary }>("/api/channels", {
		method: "POST",
		body: JSON.stringify({ agentId: "agent-tome" }),
	});
	const privateGet = await api<{ error: { code: number } }>("/api/a2a", {
		method: "POST",
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 99,
			method: "tasks/get",
			params: { id: privateChat.data.channel.id },
		}),
	});
	expect(privateGet.data.error.code).toBe(-32001);

	faux.setResponses([fauxAssistantMessage([fauxText("Hello over A2A!")])]);
	const peerAdd = await api<A2aPeerConfig>("/api/a2a/peers", {
		method: "POST",
		body: JSON.stringify({ name: "Self Peer", url: server.url, authToken: server.token }),
	});
	expect(peerAdd.status).toBe(201);
	expect(peerAdd.data.status).toBe("connected");
	expect(peerAdd.data.skills.length).toBeGreaterThan(0);

	const peerCall = await server.a2a.callPeer("Self Peer", "Ping via Bearer A2A");
	expect(peerCall.output).toContain("Hello over A2A!");

	faux.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "echo hi" }, { id: "a2a-park" })])]);
	const parkRes = await api<{
		result: { id: string; status: { state: string }; metadata: { pendingApprovalIds: string[] } };
	}>("/api/a2a", {
		method: "POST",
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 3,
			method: "tasks/send",
			params: { message: { role: "user", parts: [{ type: "text", text: "Run shell" }] } },
		}),
	});
	expect(parkRes.data.result.status.state).toBe("input-required");
	expect(parkRes.data.result.metadata.pendingApprovalIds.length).toBe(1);

	const cancelRes = await api<{ result: { status: { state: string } } }>("/api/a2a", {
		method: "POST",
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 4,
			method: "tasks/cancel",
			params: { id: parkRes.data.result.id },
		}),
	});
	expect(cancelRes.data.result.status.state).toBe("canceled");

	const getAfterCancel = await api<{ result: { status: { state: string } } }>("/api/a2a", {
		method: "POST",
		body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tasks/get", params: { id: parkRes.data.result.id } }),
	});
	expect(getAfterCancel.data.result.status.state).toBe("canceled");

	const cancelAgain = await api<{ error: { code: number } }>("/api/a2a", {
		method: "POST",
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 6,
			method: "tasks/cancel",
			params: { id: parkRes.data.result.id },
		}),
	});
	expect(cancelAgain.data.error.code).toBe(-32002);
});
