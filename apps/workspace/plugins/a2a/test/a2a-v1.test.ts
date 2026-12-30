import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type TomeServerInstance, createTomeServer } from "../../../src/http/http-server.js";

let dir: string;
let host: TomeServerInstance;
let model: ReturnType<typeof fauxProvider>;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "tome-a2a-"));
	host = await createTomeServer({ port: 0, dataDir: dir, webDistDir: null });
	model = fauxProvider();
	host.auth.models.setProvider(model.provider);
	const { provider, id } = model.getModel();
	await host.db.updateSettings({ defaultProvider: provider, defaultModel: id, onboardingCompleted: true });
});
afterEach(async () => {
	await host.close();
	await rm(dir, { recursive: true, force: true });
});

async function rpc(method: string, params: object, version = "1.0") {
	const response = await fetch(`${host.url}/api/a2a`, {
		method: "POST",
		headers: { authorization: `Bearer ${host.token}`, "Content-Type": "application/json", "A2A-Version": version },
		body: JSON.stringify({ jsonrpc: "2.0", id: "request", method, params }),
	});
	expect(response.status).toBe(200);
	return response.json();
}
const message = { messageId: "msg-1", role: "ROLE_USER", parts: [{ text: "How much?" }], contextId: "estimate" };

it("discovers a v1 JSON-RPC endpoint and gets a completed task with stable artifacts", async () => {
	const response = await fetch(`${host.url}/.well-known/agent-card.json`);
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		version: "0.0.1",
		supportedInterfaces: [{ protocolBinding: "JSONRPC", protocolVersion: "1.0", url: `${host.url}/api/a2a` }],
		securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: "Bearer" } } },
		capabilities: { streaming: false, pushNotifications: false },
	});
	model.setResponses([fauxAssistantMessage("Twenty.")]);
	const sent = await rpc("SendMessage", { message });
	expect(sent).toMatchObject({
		id: "request",
		result: {
			task: {
				id: expect.any(String),
				contextId: "estimate",
				status: { state: "TASK_STATE_COMPLETED" },
				artifacts: [{ artifactId: expect.any(String), parts: [{ text: "Twenty." }] }],
			},
		},
	});
	const { id, artifacts } = sent.result.task;
	expect(await rpc("GetTask", { id, historyLength: -1 })).toMatchObject({ error: { code: -32602 } });
	expect(await rpc("SendMessage", { message: { ...message, taskId: id, contextId: "other" } })).toMatchObject({
		error: { code: -32602 },
	});
	expect(await rpc("GetTask", { id, historyLength: 0 })).toMatchObject({
		result: { id, contextId: "estimate", artifacts, status: { state: "TASK_STATE_COMPLETED" } },
	});
	expect(await rpc("CancelTask", { id })).toMatchObject({ error: { code: -32002 } });
	expect(await rpc("SendMessage", { message: { ...message, taskId: id, messageId: "msg-2" } })).toMatchObject({
		error: { code: -32004 },
	});
	await host.db.updateAgent("agent-tome", { a2aExposed: false });
	expect(await rpc("GetTask", { id })).toMatchObject({ error: { code: -32001 } });
});

it("addresses exposed agents by ID before name and refuses an ambiguous name", async () => {
	const target = await host.db.createProfile({ name: "Planner" });
	await host.db.updateAgent(target.id, { a2aExposed: true });
	await host.db.updateAgent("agent-tome", { name: target.id });
	model.setResponses([fauxAssistantMessage("Ready.")]);
	const send = (agentId: string) => rpc("SendMessage", { message, metadata: { agentId } });
	expect(await send(target.id)).toMatchObject({ result: { task: { metadata: { agentId: target.id } } } });
	await host.db.updateAgent(target.id, { paused: true });
	expect(await send(target.id)).toMatchObject({ error: { code: -32001 } });
	await host.db.updateAgent(target.id, { paused: false });
	await host.db.updateAgent("agent-tome", { name: "PLANNER" });
	expect(await send("Planner")).toMatchObject({ error: { code: -32001 } });
	expect(await host.runtime.listChannels()).toHaveLength(1);
});

it("does not start or redirect malformed, hidden or private tasks", async () => {
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	expect(await rpc("GetTask", { id: chat.id })).toMatchObject({ error: { code: -32001 } });
	expect(await rpc("SendMessage", { message: { ...message, taskId: chat.id } })).toMatchObject({
		error: { code: -32001 },
	});
	expect(await rpc("SendMessage", { message: { ...message, role: "ROLE_AGENT" } })).toMatchObject({
		error: { code: -32602 },
	});
	expect(await rpc("SendMessage", { message: { ...message, parts: [{ text: "A" }, { data: {} }] } })).toMatchObject({
		error: { code: -32005 },
	});
	expect(await rpc("SendMessage", { message, metadata: { hopDepth: -1 } })).toMatchObject({ error: { code: -32602 } });
	expect(await rpc("SendMessage", { message }, "2.0")).toMatchObject({ error: { code: -32009 } });
	await host.db.updateAgent("agent-tome", { a2aExposed: false });
	expect(await rpc("SendMessage", { message })).toMatchObject({ error: { code: -32001 } });
	expect(await host.runtime.listChannels()).toHaveLength(1);
});

it("admits a nonblocking message, keeps approval local and cancels it", async () => {
	model.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "echo waiting" }, { id: "waiting" })])]);
	const sent = await rpc("SendMessage", { message, configuration: { returnImmediately: true } });
	expect(sent).toMatchObject({
		result: { task: { status: { state: expect.stringMatching(/^TASK_STATE_(WORKING|INPUT_REQUIRED)$/) } } },
	});
	const id = sent.result.task.id;
	await expect.poll(async () => (await rpc("GetTask", { id })).result.status.state).toBe("TASK_STATE_INPUT_REQUIRED");
	expect(
		await rpc("SendMessage", {
			message: { ...message, messageId: "remote-decision", taskId: id, parts: [{ text: "Approve this" }] },
		}),
	).toMatchObject({ error: { code: -32004 } });
	expect((await rpc("GetTask", { id })).result.status.state).toBe("TASK_STATE_INPUT_REQUIRED");
	expect(await rpc("CancelTask", { id })).toMatchObject({
		result: { id, contextId: "estimate", status: { state: "TASK_STATE_CANCELED" } },
	});
	expect(await rpc("GetTask", { id })).toMatchObject({ result: { status: { state: "TASK_STATE_CANCELED" } } });
	expect(await rpc("CancelTask", { id })).toMatchObject({ error: { code: -32002 } });
});

it("keeps canceled tasks closed to both older follow-up methods", async () => {
	model.setResponses([
		fauxAssistantMessage([fauxToolCall("bash", { command: "echo waiting" }, { id: "waiting" })]),
		fauxAssistantMessage("Unexpected work"),
	]);
	const { id } = (await rpc("SendMessage", { message })).result.task;
	const followUp = { role: "user", parts: [{ type: "text", text: "Resume the canceled task" }] };
	expect(await rpc("message/send", { message: { ...followUp, taskId: id } }, "0.3")).toMatchObject({
		error: { code: -32004 },
	});
	expect(await rpc("CancelTask", { id })).toMatchObject({ result: { status: { state: "TASK_STATE_CANCELED" } } });
	expect(await rpc("tasks/send", { id, message: followUp }, "0.3")).toMatchObject({ error: { code: -32004 } });
	expect(await rpc("message/send", { message: { ...followUp, taskId: id } }, "0.3")).toMatchObject({
		error: { code: -32004 },
	});
	const detail = await host.runtime.getChannelDetail(id);
	expect(detail?.messages.map((item) => item.content)).not.toContain("Resume the canceled task");
});

it("chooses an advertised v1 interface, polls, accepts direct messages and refreshes to a legacy peer", async () => {
	const calls: unknown[] = [];
	let legacy = false;
	let incompatible = false;
	const peer = createServer(async (req, res) => {
		res.setHeader("Content-Type", "application/json");
		const send = (value: unknown) => res.end(JSON.stringify(value));
		if (req.method === "GET") {
			if (incompatible)
				return send({
					supportedInterfaces: [{ protocolBinding: "GRPC", protocolVersion: "1.0", url: `${origin}/grpc` }],
				});
			if (legacy && req.url === "/.well-known/agent.json") return send({ url: `${origin}/old` });
			if (!legacy && req.url === "/.well-known/agent-card.json")
				return send({
					supportedInterfaces: [
						{ protocolBinding: "GRPC", protocolVersion: "1.0", url: `${origin}/grpc` },
						{ protocolBinding: "JSONRPC", protocolVersion: "1.0", url: `${origin}/v1` },
					],
				});
			res.writeHead(404).end();
			return;
		}
		let raw = "";
		for await (const chunk of req) raw += chunk;
		const body = JSON.parse(raw);
		calls.push([req.url, req.headers["a2a-version"], body.method, body.params]);
		if (body.params.message?.parts[0].text === "Mismatched") {
			return send({ jsonrpc: "2.0", id: "unrelated", result: { message: { parts: [{ text: "Wrong reply" }] } } });
		}
		const task = {
			id: "remote",
			contextId: "one",
			status: { state: "TASK_STATE_COMPLETED" },
			artifacts: [{ artifactId: "answer", parts: [{ text: "Ready" }] }],
		};
		const result = legacy
			? { ...task, status: { state: "completed" } }
			: body.method === "GetTask"
				? task
				: body.params.message.parts[0].text === "Direct"
					? { message: { role: "ROLE_AGENT", messageId: "reply", parts: [{ text: "Hello" }] } }
					: { task: { ...task, artifacts: [], status: { state: "TASK_STATE_WORKING" } } };
		send({ jsonrpc: "2.0", id: body.id, result });
		return undefined;
	});
	await new Promise<void>((ok) => peer.listen(0, "127.0.0.1", ok));
	const address = peer.address();
	if (!address || typeof address === "string") throw new Error("Missing port");
	const origin = `http://127.0.0.1:${address.port}`;
	try {
		const config = await host.a2a.addPeer({ name: "Studio", url: origin });
		expect(config.status).toBe("connected");
		expect(await host.a2a.callPeer("Studio", "Ask")).toMatchObject({
			taskId: "remote",
			state: "completed",
			output: "Ready",
		});
		expect(calls).toMatchObject([
			[
				"/v1",
				"1.0",
				"SendMessage",
				{ message: { role: "ROLE_USER", messageId: expect.any(String), parts: [{ text: "Ask" }] } },
			],
			["/v1", "1.0", "GetTask", { id: "remote" }],
		]);
		expect(await host.a2a.callPeer("Studio", "Direct")).toMatchObject({ state: "completed", output: "Hello" });
		await expect(host.a2a.callPeer("Studio", "Mismatched")).rejects.toThrow("Invalid A2A agent response");
		legacy = true;
		await host.a2a.refreshPeer(config.id);
		await host.a2a.callPeer("Studio", "Old");
		expect(calls.at(-1)).toMatchObject(["/old", undefined, "tasks/send", {}]);
		incompatible = true;
		const before = calls.length;
		expect(await host.a2a.refreshPeer(config.id)).toMatchObject({ status: "error" });
		await expect(host.a2a.callPeer("Studio", "Blocked")).rejects.toThrow(/refresh/i);
		const invalid = await host.a2a.addPeer({ name: "Studio", url: origin });
		expect(invalid.status).toBe("error");
		expect(invalid.slug).not.toBe(config.slug);
		await expect(host.a2a.callPeer(invalid.id, "Blocked")).rejects.toThrow(/refresh/i);
		expect(calls).toHaveLength(before);
	} finally {
		peer.close();
	}
});

it("separates local skill discovery from publication and invocation by peers", async () => {
	const rule = {
		slug: "report",
		title: "Private report",
		agentIds: ["agent-tome"],
		summary: "Owner details",
		instructions: "Write a report",
		discoverable: true,
	};
	await host.db.skills.upsert(rule);
	const card = async () => (await fetch(`${host.url}/.well-known/agent-card.json`)).text();
	expect(await card()).not.toContain(rule.summary);
	const call = () => rpc("SendMessage", { message, skillSlug: rule.slug });
	expect(await call()).toMatchObject({ error: { code: -32001 } });
	expect(await host.runtime.listChannels()).toHaveLength(0);
	await host.db.skills.upsert({ ...rule, shareWithPeers: true });
	expect(await card()).toContain(rule.summary);
	model.setResponses([fauxAssistantMessage("Drafted")]);
	expect(await call()).toHaveProperty("result.task");
	await host.db.skills.upsert({ ...rule, shareWithPeers: true, agentIds: ["other"] });
	expect(await card()).not.toContain(rule.summary);
	expect(await call()).toMatchObject({ error: { code: -32001 } });
});

it("keeps the peer's finished task separate from later owner messages", async () => {
	model.setResponses([fauxAssistantMessage("Public answer"), fauxAssistantMessage("Private answer")]);
	const { id, artifacts } = (await rpc("SendMessage", { message })).result.task;
	const receipt = await host.runtime.sendMessage(id, { content: "Private follow-up" });
	await expect.poll(async () => (await host.runtime.store.getSubmission(receipt.submissionId))?.status).toBe("done");
	expect(await rpc("GetTask", { id, metadata: { tomeActivity: true } })).toMatchObject({
		result: { artifacts, status: { state: "TASK_STATE_COMPLETED" } },
	});
	await host.close();
	host = await createTomeServer({ port: 0, dataDir: dir, webDistDir: null });
	expect(await rpc("GetTask", { id })).toMatchObject({
		result: { artifacts, status: { state: "TASK_STATE_COMPLETED" } },
	});
});

it.each([
	["aborted", "CANCELED"],
	["error", "FAILED"],
] as const)(
	"keeps %s responses consistent between send and poll without partial artifacts",
	async (stopReason, expected) => {
		model.setResponses([fauxAssistantMessage("Incomplete draft", { stopReason, errorMessage: "Stopped" })]);
		const snapshot = { status: { state: `TASK_STATE_${expected}` }, artifacts: [] };
		const { task } = (await rpc("SendMessage", { message })).result;
		expect(task).toMatchObject(snapshot);
		expect(await rpc("GetTask", { id: task.id })).toMatchObject({ result: snapshot });
	},
);

it("requires a task receipt and reports admission failures with the original request ID", async () => {
	const chat = await host.runtime.createChannel({ agentId: "agent-tome", startedBy: "a2a" });
	expect(await rpc("GetTask", { id: chat.id })).toMatchObject({ error: { code: -32001 } });
	const fail = vi.spyOn(host.runtime, "runA2aTask").mockRejectedValueOnce(new Error("Task unavailable."));
	try {
		expect(await rpc("SendMessage", { message })).toMatchObject({
			id: "request",
			error: { code: -32000, message: "Task unavailable." },
		});
	} finally {
		fail.mockRestore();
	}
});

it("does not stop newer owner work if a peer cancellation arrives between runs", async () => {
	const pending = (call: string) =>
		fauxAssistantMessage([fauxToolCall("bash", { command: "echo waiting" }, { id: call })]);
	model.setResponses([pending("peer-wait"), pending("owner-wait")]);
	const { id } = (await rpc("SendMessage", { message })).result.task;
	const mark = host.db.markChannelA2aCanceled.bind(host.db);
	const waiting = async () =>
		(await host.db.approvals.list({ channelId: id, status: "pending" })).map((item) => item.toolCallId);
	expect(await waiting()).toEqual(["peer-wait"]);
	const write = vi.spyOn(host.db, "markChannelA2aCanceled").mockImplementationOnce(async (chat) => {
		await mark(chat);
		await host.runtime.stopChannel(chat);
		await host.runtime.sendMessage(chat, { content: "Run my check instead." });
		await expect.poll(waiting).toEqual(["owner-wait"]);
	});
	try {
		expect(await rpc("CancelTask", { id })).toMatchObject({ result: { status: { state: "TASK_STATE_CANCELED" } } });
		expect(await waiting()).toEqual(["owner-wait"]);
	} finally {
		write.mockRestore();
		await host.runtime.stopChannel(id);
	}
});
