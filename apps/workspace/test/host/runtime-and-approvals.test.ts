import { expectPresent } from "../../../../test/expect-present.ts";
import { openEventsWs, waitFor } from "./fixtures/test-server.js";
import { closeInOrder } from "../../src/shutdown.js";
import { spawnSync } from "node:child_process";
import { chatTerminals } from "../../plugins/execution/server/terminals.js";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineExtension, defineTool } from "@tome/agent";
import { Type, fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from "@tome/ai";
import type {
	ApprovalRule,
	BootstrapData,
	ApprovalRequest,
	ChannelDetail,
	ChannelSummary,
	ServerEvent,
} from "@tome/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { type CreateServerOptions, createTomeServer } from "../../src/http/http-server.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
	await closeInOrder(cleanups.splice(0).reverse());
});

async function startTestServer(extensions: CreateServerOptions["extensions"] = []) {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-e2e-"));
	const server = await createTomeServer({
		port: 0,
		extensions,
		dataDir,
		webDistDir: null,
		useLock: false,
	});
	cleanups.push(async () => {
		try {
			await server.close();
		} finally {
			rmSync(dataDir, { recursive: true, force: true });
		}
	});

	const faux = fauxProvider({
		provider: "faux-test",
		models: [{ id: "faux-1", name: "Faux 1", reasoning: true }],
	});
	server.auth.models.setProvider(faux.provider);
	await server.db.updateSettings({
		defaultProvider: "faux-test",
		defaultModel: "faux-1",
		onboardingCompleted: true,
	});

	const api = async <T = unknown>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> => {
		const res = await fetch(`${server.url}${path}`, {
			...init,
			headers: {
				"content-type": "application/json",
				"x-tome-token": server.token,
				...(init?.headers ?? {}),
			},
		});
		const text = await res.text();
		return {
			status: res.status,
			data: (text ? JSON.parse(text) : null) as T,
		};
	};

	return { server, faux, api, dataDir };
}

it("returns the same public settings on startup, read and partial update", async () => {
	const { api, server } = await startTestServer();
	const initial = (await api<BootstrapData>("/api/bootstrap")).data.settings;
	expect(initial).not.toHaveProperty("defaultProvider");
	expect(initial).not.toHaveProperty("defaultModel");
	expect(initial).not.toHaveProperty("defaultThinking");
	expect((await api("/api/settings")).data).toEqual(initial);
	const response = await api("/api/settings", {
		method: "PATCH",
		body: JSON.stringify({ userName: "  Jamie  " }),
	});
	expect(response).toEqual({ status: 200, data: { ...initial, userName: "Jamie" } });
	expect((await api<BootstrapData>("/api/bootstrap")).data.settings).toEqual(response.data);
	expect((await server.db.getSettings()).defaultModel).toBe("faux-1");
});

it("overlaps independent inspections and keeps mixed tool batches ordered", async () => {
	const events: string[] = [];
	let release = () => {};
	const gate = new Promise<void>((done) => {
		release = done;
	});
	const { server, faux } = await startTestServer([
		{
			name: "observe-batches",
			hooks: {
				beforeTool: async (call) => {
					events.push(`start:${call.name}`);
					if (call.name === "ls") await Promise.race([gate, new Promise((done) => setTimeout(done, 400))]);
					if (call.name === "find") release();
					return { kind: "allow" };
				},
				afterTool: async (call, result) => {
					events.push(`end:${call.name}`);
					return result;
				},
			},
		},
	]);
	const profile = await server.db.createProject({
		name: "Inspector",
		enabledTools: ["ls", "find", "propose_appearance"],
	});
	const ch = await server.runtime.createChannel({ agentId: profile.id });
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("ls", { path: "." }, { id: "first" }),
			fauxToolCall("find", { query: "*.txt" }, { id: "second" }),
		]),
		fauxAssistantMessage([
			fauxToolCall("ls", { path: "." }, { id: "third" }),
			fauxToolCall("propose_appearance", { theme: "dark" }, { id: "fourth" }),
		]),
		fauxAssistantMessage("Checked"),
	]);
	await server.runtime.sendMessage(ch.id, { content: "Check files" });
	await expect.poll(() => server.runtime.isChannelRunning(ch.id), { timeout: 6000 }).toBe(false);
	expect(events.slice(0, 2).sort()).toEqual(["start:find", "start:ls"]);
	expect(events.slice(4)).toEqual(["start:ls", "end:ls", "start:propose_appearance", "end:propose_appearance"]);
});
describe("tome server runtime, durable approvals, skills and audit", () => {
	it("refuses reconnects while the host is draining browser sessions", async () => {
		const { server } = await startTestServer();
		const { ws } = await openEventsWs(server);
		const closeComputer = server.computer.close.bind(server.computer);
		const draining = Promise.withResolvers<void>();
		const resume = Promise.withResolvers<void>();
		server.computer.close = async () => {
			draining.resolve();
			await resume.promise;
			await closeComputer();
		};
		const closed = server.close();
		try {
			await draining.promise;
			const reconnect = await openEventsWs(server).catch(() => null);
			reconnect?.ws.terminate();
			expect(reconnect).toBeNull();
		} finally {
			ws.terminate();
			resume.resolve();
			await closed;
		}
	});

	it("keeps a chat waiting even when newer requests fill the approval list", async () => {
		const { server, api } = await startTestServer();
		const agentId = "agent-tome";
		const first = await server.runtime.createChannel({ agentId });
		const second = await server.runtime.createChannel({ agentId });
		for (let i = 0; i <= 200; i++) {
			await server.db.upsertPendingApproval({
				channelId: i ? second.id : first.id,
				agentId,
				runId: i ? "newer" : "older",
				toolCallId: String(i),
				toolName: "write",
				args: {},
				argsHash: "hash",
				scope: "project",
				reason: "confirm",
			});
		}
		const waiting = async () =>
			(await api<ChannelSummary[]>("/api/channels")).data.filter((c) => c.waitingApproval).map((c) => c.id);
		expect(new Set(await waiting())).toEqual(new Set([first.id, second.id]));
		expect((await server.runtime.getChannelSummary(first.id))?.waitingApproval).toBe(true);
		await server.db.cancelPendingApprovalsForRun("older");
		expect(await waiting()).toEqual([second.id]);
	});

	it("treats percent and underscore as literal text in chat search", async () => {
		const { server, api } = await startTestServer();
		const agentId = "agent-tome";
		const hit = await server.runtime.createChannel({ agentId });
		const miss = await server.runtime.createChannel({ agentId });
		await server.db.updateChannel(hit.id, { summary: "Build_50%" });
		await server.db.updateChannel(miss.id, { summary: "BuildX50" });
		for (const q of ["build_", "50%"]) {
			const { data } = await api<ChannelSummary[]>(`/api/channels?q=${encodeURIComponent(q)}`);
			expect(data.map((c) => c.id)).toEqual([hit.id]);
		}
	});

	it("rejects unauthorized, DNS-rebound, cross-site, and malformed HTTP requests cleanly", async () => {
		const { server, api, dataDir } = await startTestServer();
		const res = await fetch(`${server.url}/api/bootstrap`);
		expect(res.status).toBe(401);

		const health = await fetch(`${server.url}/api/health`);
		expect(health.status).toBe(200);
		expect(await health.json()).toMatchObject({ ok: true, service: "tome", version: "0.0.1" });

		const crossSite = await fetch(`${server.url}/api/health`, {
			headers: { "sec-fetch-site": "cross-site" },
		});
		expect(crossSite.status).toBe(403);

		const badHostStatus = await new Promise<number>((resolve, reject) => {
			const req = http.request(
				{
					host: "127.0.0.1",
					port: server.port,
					path: "/api/health",
					headers: { Host: `attacker.example:${server.port}` },
				},
				(response) => {
					response.resume();
					resolve(response.statusCode ?? 0);
				},
			);
			req.on("error", reject);
			req.end();
		});
		expect(badHostStatus).toBe(403);

		const malformed = await fetch(`${server.url}/api/agents/%E0%A4%A`, {
			headers: { "x-tome-token": server.token },
		});
		expect(malformed.status).toBe(400);

		const badLimit = await api("/api/audit?limit=abc");
		expect(badLimit.status).toBe(200);

		const badWorkspace = await api("/api/settings", {
			method: "PATCH",
			body: JSON.stringify({ defaultWorkspaceDir: dataDir }),
		});
		expect(badWorkspace.status).toBe(400);
	});

	it("streams assistant replies, persists transcripts, and supports durable tool approval allow + deny + standing rules", async () => {
		const { server, faux, api } = await startTestServer();
		await server.db.updateSettings({ askFirst: true });
		const { ws, events } = await openEventsWs(server);
		cleanups.push(async () => {
			ws.close();
		});

		faux.setResponses([
			fauxAssistantMessage([
				fauxThinking("I will create hello.txt in the workspace."),
				fauxToolCall("write", { path: "hello.txt", content: "Hello from tome!" }, { id: "call-write-1" }),
			]),
			fauxAssistantMessage([fauxToolCall("bash", { command: "echo forbidden-run" }, { id: "call-bash-1" })]),
			fauxAssistantMessage([fauxText("I created hello.txt and skipped the command you declined.")]),
		]);

		const created = await api<{ channel: ChannelSummary; runId: string }>("/api/channels", {
			method: "POST",
			body: JSON.stringify({
				agentId: "agent-tome",
				message: "Create hello.txt and run a check",
			}),
		});
		expect(created.status).toBe(201);
		const channelId = created.data.channel.id;

		const writeApprovalEvent = await waitFor(() =>
			events.find((e) => e.type === "approval.pending" && e.approval.toolCallId === "call-write-1"),
		);
		expect(writeApprovalEvent.type).toBe("approval.pending");
		const writeApproval = (writeApprovalEvent as Extract<ServerEvent, { type: "approval.pending" }>).approval;
		expect(writeApproval.toolName).toBe("write");

		const approveRes = await api<ApprovalRequest>(`/api/approvals/${writeApproval.id}/decide`, {
			method: "POST",
			body: JSON.stringify({ decision: "allow_once" }),
		});
		expect(approveRes.status).toBe(200);
		expect(approveRes.data.status).toBe("allow_once");

		const bashApprovalEvent = await waitFor(() =>
			events.find((e) => e.type === "approval.pending" && e.approval.toolCallId === "call-bash-1"),
		);
		const bashApproval = (bashApprovalEvent as Extract<ServerEvent, { type: "approval.pending" }>).approval;
		expect(bashApproval.toolName).toBe("bash");

		const denyRes = await api<ApprovalRequest>(`/api/approvals/${bashApproval.id}/decide`, {
			method: "POST",
			body: JSON.stringify({ decision: "deny" }),
		});
		expect(denyRes.status).toBe(200);
		expect(denyRes.data.status).toBe("deny");

		await waitFor(() => events.find((e) => e.type === "stream.end" && e.channelId === channelId));

		const agent = expectPresent(await server.db.getAgent("agent-tome"));
		expect(existsSync(join(agent.workspaceDir, "hello.txt"))).toBe(true);
		expect(readFileSync(join(agent.workspaceDir, "hello.txt"), "utf8")).toBe("Hello from tome!");

		const detail = await api<ChannelDetail>(`/api/channels/${channelId}`);
		expect(detail.status).toBe(200);
		expect(detail.data.pendingApprovals).toHaveLength(0);
		const assistantMsgs = detail.data.messages.filter((m) => m.role === "assistant");
		expect(assistantMsgs.some((m) => m.content.includes("created hello.txt"))).toBe(true);
		const allTools = assistantMsgs.flatMap((m) => m.toolCalls ?? []);
		expect(allTools.find((t) => t.id === "call-write-1")?.status).toBe("done");
		expect(allTools.find((t) => t.id === "call-bash-1")?.status).toBe("denied");

		const csvRes = await fetch(`${server.url}/api/audit/export.csv`, {
			headers: { "x-tome-token": server.token },
		});
		expect(csvRes.status).toBe(200);
		const csv = await csvRes.text();
		expect(csv).toContain("Time,Agent,Started By");
		expect(csv).toContain("Denied by user");
	});

	it("starts with one profile and lets the owner add one without installing any templates", async () => {
		const { api } = await startTestServer();
		const load = async () => (await api<BootstrapData>("/api/bootstrap")).data;
		const first = await load();
		expect(first.agents).toMatchObject([{ id: "agent-tome", name: "tome", builtIn: true }]);
		expect(first.skills).toEqual([]);
		expect(first).not.toHaveProperty("agentTemplates");

		const created = await api<{ id: string }>("/api/agents", {
			method: "POST",
			body: JSON.stringify({ name: "Writer", instructions: "Check spelling." }),
		});
		expect(created.status).toBe(201);
		const next = await load();
		expect(next.agents).toMatchObject([first.agents[0], { id: created.data.id, kind: "profile", builtIn: false }]);
		expect(next.skills).toEqual([]);
	});

	it("keeps projects in their own workspace and enforces an empty tool list", async () => {
		const { server, faux, api } = await startTestServer();
		const { ws, events } = await openEventsWs(server);
		cleanups.push(async () => {
			ws.close();
		});

		const reader = await server.db.createProject({ name: "Reader", enabledTools: ["read"] });

		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("read", { path: "../../etc/passwd" }, { id: "call-escape" })]),
			fauxAssistantMessage([fauxText("Check complete.")]),
		]);

		const inspected = await api<{ channel: ChannelSummary }>("/api/channels", {
			method: "POST",
			body: JSON.stringify({ agentId: reader.id, message: "Check the workspace" }),
		});
		expect(inspected.status).toBe(201);
		await waitFor(() =>
			events.find((event) => event.type === "stream.end" && event.channelId === inspected.data.channel.id),
		);
		const detail = await api<ChannelDetail>(`/api/channels/${inspected.data.channel.id}`);
		const escapeCall = detail.data.messages.flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "call-escape");
		expect(escapeCall?.isError).toBe(true);
		expect(escapeCall?.result).toMatch(/outside|forbidden/i);

		const lockedAgent = await server.db.createProject({
			name: "Locked agent",
			enabledTools: [],
			toolPolicy: "auto_approve",
		});
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("ls", { path: "." }, { id: "call-disabled-ls" })]),
			fauxAssistantMessage([fauxText("Tool was disabled.")]),
		]);
		const lockedChat = await api<{ channel: ChannelSummary }>("/api/channels", {
			method: "POST",
			body: JSON.stringify({ agentId: lockedAgent.id, message: "List files" }),
		});
		expect(lockedChat.status).toBe(201);
		await waitFor(() => events.find((e) => e.type === "stream.end" && e.channelId === lockedChat.data.channel.id));
		const lockedDetail = await api<ChannelDetail>(`/api/channels/${lockedChat.data.channel.id}`);
		const disabledCall = lockedDetail.data.messages
			.flatMap((m) => m.toolCalls ?? [])
			.find((t) => t.id === "call-disabled-ls");
		expect(disabledCall?.isError).toBe(true);
		expect(disabledCall?.result).toMatch(/not available|turned off/i);
	});
	it("runs a host extension only after approval and reuses its exact rule for that agent", async () => {
		let reads = 0;
		const label = defineTool({
			name: "workspace_label",
			description: "Return the project label.",
			parameters: Type.Object({}),
			async execute() {
				reads++;
				return { output: [{ type: "text", text: "Research" }] };
			},
		});
		const { server, api, faux } = await startTestServer([defineExtension({ name: "labels", tools: [label] })]);
		await server.db.updateSettings({ askFirst: true });
		const bootstrap = await api<BootstrapData>("/api/bootstrap");
		expect(bootstrap.data.extensionTools).toEqual(["workspace_label"]);
		await server.db.changeTools("agent-tome", { workspace_label: true });
		const profile = await server.db.createProject({
			name: "Reader",
			enabledTools: [label.name],
			toolPolicy: "ask_destructive",
		});
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall(label.name, {}, { id: "label-first" })]),
			fauxAssistantMessage([fauxToolCall(label.name, {}, { id: "label-second" })]),
			fauxAssistantMessage([fauxText("Project label is Research.")]),
		]);
		const chat = await api<{ channel: ChannelSummary }>("/api/channels", {
			method: "POST",
			body: JSON.stringify({ agentId: profile.id, message: "Read the project label twice" }),
		});
		const pending = await waitFor(
			async () => (await server.db.listApprovals({ channelId: chat.data.channel.id, status: "pending" }))[0],
		);
		expect(reads).toBe(0);
		const route = `/api/approvals/${pending.id}/decide`;
		const decisions = await Promise.all(
			[1, 2].map(() =>
				api<ApprovalRequest>(route, { method: "POST", body: JSON.stringify({ decision: "allow_always" }) }),
			),
		);
		expect(decisions.map((d) => d.data.status)).toEqual(["allow_always", "allow_always"]);
		await waitFor(async () =>
			(await api<ChannelDetail>(`/api/channels/${chat.data.channel.id}`)).data.messages.find((m) =>
				m.content.includes("Project label is Research."),
			),
		);
		expect(reads).toBe(2);
		const rules = (await api<ApprovalRule[]>("/api/approval-rules")).data;
		expect(rules.filter((rule) => rule.agentId === profile.id)).toMatchObject([
			{ toolName: label.name, scopeMatch: "exact" },
		]);
		expect((await server.db.listAuditEvents()).filter((row) => row.decision === "Approved (always)")).toHaveLength(1);
		expect(await server.db.listApprovalWakes()).toEqual([]);
	});
});

it.skipIf(spawnSync("tmux", ["-V"]).status !== 0)(
	"lets the owner attach to a shell opened by the agent in this chat",
	async () => {
		const { server, api, faux } = await startTestServer();
		const agentId = "agent-tome";
		await server.db.updateAgent(agentId, { enabledTools: ["terminal"] });
		const agent = await server.db.getAgent(agentId);
		const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const other = await server.runtime.createChannel({ agentId });
		const sessions = chatTerminals(server.db.dataDir, chat.id, expectPresent(agent).workspaceDir);
		let socket: WebSocket | undefined;
		try {
			faux.setResponses([
				fauxAssistantMessage([fauxToolCall("terminal", { action: "open" }, { id: "start" })]),
				fauxAssistantMessage([
					fauxToolCall(
						"terminal",
						{ action: "send", text: "printf 'AGENT_%s\\n' ONLINE", key: "Enter" },
						{ id: "print" },
					),
				]),
				fauxAssistantMessage("Started the session."),
			]);
			await server.runtime.sendMessage(chat.id, { content: "Start my shell" });
			const list = async (id: string) => (await api(`/api/terminals?agentId=${agentId}&channelId=${id}`)).data;
			await expect.poll(() => list(chat.id), { timeout: 5000 }).toEqual(["main"]);
			expect(await list(other.id)).toEqual([]);
			await expect.poll(() => sessions.read("main"), { timeout: 5000 }).toContain("AGENT_ONLINE");
			socket = new WebSocket(
				server.url.replace("http:", "ws:") +
					"/ws/computers/" +
					agentId +
					"/terminal?channelId=" +
					chat.id +
					"&session=main",
				[`tome-token.${server.token}`],
			);
			let transcript = "";
			socket.on("message", (data) => {
				transcript += data.toString();
			});
			socket.on("error", (e) => {
				transcript += e.message;
			});
			await expect.poll(() => transcript, { timeout: 4500 }).toContain("AGENT_ONLINE");
			await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
			faux.setResponses([
				...["list", "read", "send", "close"].map((action) =>
					fauxAssistantMessage([fauxToolCall("terminal", { action }, { id: `terminal-${action}` })]),
				),
				fauxAssistantMessage("Closed the session."),
			]);
			await server.runtime.sendMessage(chat.id, { content: "Read the shell output and close the terminal" });
			await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
			const calls = expectPresent(await server.runtime.getChannelDetail(chat.id)).messages.flatMap(
				(m) => m.toolCalls ?? [],
			);
			expect(calls.find((c) => c.id === "terminal-read")?.result).toContain("AGENT_ONLINE");
			expect(calls.find((c) => c.id === "terminal-send")?.isError).toBe(true);
			expect(await list(chat.id)).toEqual([]);
		} finally {
			socket?.close();
			for (const name of await sessions.list()) await sessions.close(name);
		}
	},
	18000,
);

it("ignores a delayed stop for the previous reply and preserves the current decision", async () => {
	const { server, faux, api } = await startTestServer();
	await server.db.updateSettings({ askFirst: true });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const url = `/api/channels/${chat.id}`;
	faux.setResponses([
		fauxAssistantMessage("First"),
		fauxAssistantMessage([fauxToolCall("write", { path: "note.txt", content: "Second" }, { id: "pending-write" })]),
	]);
	const first = await server.runtime.sendMessage(chat.id, { content: "First" });
	await waitFor(async () => (!(await server.runtime.isChannelRunning(chat.id)) ? true : undefined));
	const second = await server.runtime.sendMessage(chat.id, { content: "Second" });
	expect(second.runId).toBeTruthy();
	expect(first.runId).not.toBe(second.runId);
	const pending = () => server.db.listApprovals({ channelId: chat.id, status: "pending" });
	const approval = await waitFor(async () => (await pending())[0]);
	const stop = (runId: string | null) =>
		api(`${url}/stop?runId=${encodeURIComponent(expectPresent(runId))}`, { method: "POST" });
	expect((await stop(first.runId)).status).toBe(200);
	expect(await server.runtime.isChannelRunning(chat.id)).toBe(true);
	expect((await pending()).map((a) => a.id)).toEqual([approval.id]);
	expect((await stop(second.runId)).status).toBe(200);
	expect(await pending()).toHaveLength(0);
	await waitFor(async () => (!(await server.runtime.isChannelRunning(chat.id)) ? true : undefined));
});

it("retains a chat for retry when its work could not be stopped", async () => {
	const { server, api } = await startTestServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const url = `/api/channels/${chat.id}`;
	const stop = vi.spyOn(server.runtime, "stopChannel").mockRejectedValueOnce(new Error("Cannot stop"));
	try {
		expect((await api(url, { method: "DELETE" })).status).toBe(500);
		expect(await server.db.getChannel(chat.id)).toBeDefined();
		expect((await api(url, { method: "DELETE" })).status).toBe(200);
		expect(await server.db.getChannel(chat.id)).toBeUndefined();
	} finally {
		stop.mockRestore();
	}
});

it("ends the live reply and accepts the next turn when the sidebar summary fails", async () => {
	const { server, faux } = await startTestServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const { ws, events } = await openEventsWs(server);
	const update = server.db.updateChannel.bind(server.db);
	let failed = false;
	const spy = vi.spyOn(server.db, "updateChannel").mockImplementation(async (id, patch) => {
		if (!failed && patch.lastMessageRole === "assistant") {
			failed = true;
			throw new Error("Cannot save summary");
		}
		return update(id, patch);
	});
	try {
		faux.setResponses([fauxAssistantMessage("First"), fauxAssistantMessage("Second")]);
		const first = await server.runtime.sendMessage(chat.id, { content: "Hello" });
		await waitFor(() => (failed ? true : undefined));
		const second = await server.runtime.sendMessage(chat.id, { content: "Next" });
		await waitFor(() => events.find((e) => e.type === "stream.end" && e.runId === second.runId));
		expect(events.filter((e) => e.type === "stream.end").map((e) => e.runId)).toEqual([first.runId, second.runId]);
		expect((await server.db.getChannel(chat.id))?.lastMessage).toBe("Second");
	} finally {
		spy.mockRestore();
		ws.close();
	}
});

it("reports a saved model change that could not be applied to the current chat", async () => {
	const { server, api } = await startTestServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const sync = vi.spyOn(server.runtime, "syncChannelConfig").mockRejectedValueOnce(new Error("Cannot sync"));
	const apply = () =>
		api<{ error: string }>(`/api/channels/${chat.id}`, {
			method: "PATCH",
			body: JSON.stringify({ thinkingLevel: "low" }),
		});
	try {
		const result = await apply();
		expect(result.status).toBe(503);
		expect(result.data.error).toMatch(/saved.*retry/i);
		expect((await server.db.getChannel(chat.id))?.thinkingLevel).toBe("low");
		expect((await apply()).status).toBe(200);
	} finally {
		sync.mockRestore();
	}
});
