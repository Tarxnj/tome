import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { vi, expect, it } from "vitest";
import { startServer, waitFor, scriptCall } from "../../../test/host/fixtures/test-server.js";
import { reviewChat } from "../../a2a/server/thread-copy.js";
import { answer, assignment } from "../server/results.js";
import { expectPresent } from "../../../../../test/expect-present.ts";

const agentId = "agent-tome";
const helper = { role: "Reader", name: "reader", task: "Read the draft", context: "fork" };
const tool = (id: string, name: string, args: Parameters<typeof fauxToolCall>[1]) =>
	fauxAssistantMessage([name !== "spawn_subagent" ? scriptCall(name, args, id) : fauxToolCall(name, args, { id })]);

it("never reports a partially streamed failure as a finished assignment", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const parent = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	faux.setResponses([
		tool("new", "spawn_subagent", helper),
		fauxAssistantMessage("Unsafe to trust", { stopReason: "error" }),
		fauxAssistantMessage("Tried once."),
		tool("again", "message_subagent", { name: "reader", action: "send", message: "Try again." }),
		fauxAssistantMessage("Failed draft", { stopReason: "error", errorMessage: "Document missing." }),
		fauxAssistantMessage("Response seen."),
	]);
	for (const content of ["Ask", "Ask again"]) {
		await server.runtime.sendMessage(parent.id, { content });
		await waitFor(async () => !(await server.runtime.isChannelRunning(parent.id)) || undefined);
		expect(await server.db.listSubagents(parent.id)).toMatchObject([{ status: "failed", summary: null }]);
	}
	const calls = expectPresent(await server.runtime.getChannelDetail(parent.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	expect(calls).toMatchObject([
		{ id: "new", isError: true },
		{ id: "again", isError: true },
		{ id: "again/c1", isError: true, result: "Document missing." },
	]);
	expect(calls[1]?.result).toContain("Document missing.");
	const child = expectPresent((await server.db.listSubagents(parent.id))[0]);
	const copy = await reviewChat(server.runtime, child.childChannelId);
	expect(copy.text).not.toMatch(/Unsafe to trust|Failed draft/);
});

it("preserves a requested JSON field even if its key has special object semantics", () => {
	const value = answer('{"__proto__":"literal","constructor":1,"extra":"skip"}', {
		resultFields: { ["__proto__"]: "string", constructor: "number" } as const,
	});
	expect(JSON.stringify(value)).toBe('{"__proto__":"literal","constructor":1}');
});

it("rejects invalid and oversized reply schemas before launching any helper", () => {
	for (const schema of [{ type: "unrecognized" }, { description: "x".repeat(16000) }]) {
		expect(() => assignment("Read", { resultSchema: schema })).toThrow(/valid JSON Schema/);
	}
});

it("keeps concurrent helper updates and ignores a late approval after completion", async () => {
	const {
		server: { runtime, db },
	} = await startServer();
	const parent = await runtime.createChannel({ agentId });
	const child = await runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: parent.id });
	const { id } = await db.createSubagent({
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		kind: "subagent",
		role: "Check",
		task: "Count",
		readOnly: true,
	});
	const finishedAt = new Date().toISOString();
	await Promise.all([
		db.updateSubagent(id, { summary: "Five" }),
		db.updateSubagent(id, { status: "completed", finishedAt }),
	]);
	expect(await db.getSubagent(id)).toMatchObject({ status: "completed", summary: "Five", finishedAt });
	for (const status of ["waiting_approval", "running"] as const) {
		expect(await db.updateSubagent(id, { status })).toMatchObject({
			status: "completed",
			summary: "Five",
			finishedAt,
		});
	}
	expect(await db.updateSubagent(id, { status: "running", summary: null, finishedAt: null })).toMatchObject({
		status: "running",
		summary: null,
		finishedAt: null,
	});
});

it.each(["correction", "saved answer"])("keeps a helper stop during a %s", async (stage) => {
	const { server, faux } = await startServer();
	const { runtime, db } = server;
	await db.updateSettings({ askFirst: false });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const ready = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const hold = (signal: AbortSignal) => {
		signal.addEventListener("abort", () => release.resolve(), { once: true });
		ready.resolve();
		return release.promise;
	};
	const correction = stage === "correction";
	if (!correction) {
		runtime.reloadExtensions([
			{
				name: "hold-answer",
				hooks: {
					async onYield(message, api) {
						if (message.content.some((c) => c.type === "text" && c.text === "Held answer"))
							await hold(api.signal);
					},
				},
			},
		]);
	}
	faux.setResponses([
		tool("reader", "spawn_subagent", {
			...helper,
			wait: true,
			...(correction && { repair: true, resultSchema: { type: "integer" } }),
		}),
		fauxAssistantMessage(correction ? "three" : "Held answer"),
	]);
	if (correction)
		faux.appendResponses([
			async (_context, options) => {
				await hold(expectPresent(options?.signal));
				return fauxAssistantMessage("3");
			},
		]);
	faux.appendResponses([fauxAssistantMessage("Stopped."), fauxAssistantMessage("4")]);
	try {
		await runtime.sendMessage(parent.id, { content: "Count the revisions." });
		await ready.promise;
		const child = expectPresent((await db.listSubagents(parent.id))[0]);
		await runtime.stopChannel(child.childChannelId);
		await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
		const detail = expectPresent(await runtime.getChannelDetail(parent.id));
		const call = detail.messages.flatMap((m) => m.toolCalls ?? []).find((c) => c.id === "reader");
		expect(call).toMatchObject({ isError: true, result: expect.stringContaining("cancelled") });
		const current = () => db.getSubagent(child.id);
		await expect.poll(async () => (await current())?.finishedAt).toBeTruthy();
		expect(await current()).toMatchObject({ status: "cancelled", error: "Cancelled", summary: null });

		await runtime.sendMessage(child.childChannelId, { content: "Count again." });
		await expect.poll(current).toMatchObject({ status: "completed", error: null, summary: "4" });
	} finally {
		release.resolve();
	}
});

it("allows one formatting correction and blocks side effects during the correction", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const parent = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const schema = { type: "integer" };
	faux.setResponses([
		tool("first", "spawn_subagent", { ...helper, repair: true, resultSchema: schema }),
		fauxAssistantMessage("2"),
		fauxAssistantMessage("Fine."),
		tool("second", "message_subagent", {
			name: "reader",
			action: "send",
			message: "Count again.",
			repair: true,
			resultSchema: schema,
		}),
		fauxAssistantMessage("three"),
		tool("action", "write", { path: "not-allowed.txt", content: "repeated work" }),
		fauxAssistantMessage("3"),
		fauxAssistantMessage("Checked."),
	]);
	for (const content of ["Ask", "Ask again"]) {
		await server.runtime.sendMessage(parent.id, { content });
		await waitFor(async () => !(await server.runtime.isChannelRunning(parent.id)) || undefined);
	}
	const child = expectPresent((await server.db.listSubagents(parent.id))[0]);
	const transcript = expectPresent(await server.runtime.getChannelDetail(child.childChannelId));
	const write = transcript.messages.flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "action");
	expect(write).toMatchObject({ isError: true, result: expect.stringContaining("Only JSON formatting") });
	expect(child.summary).toBe("3");
});

it("lists peers and delegates a structured reply only to an available project", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const parent = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const paused = await server.db.createProject({ name: "Paused" });
	await server.db.updateAgent(paused.id, { paused: true });
	await server.db.createProject({ name: "Active", toolPolicy: "auto_approve" });
	await server.a2a.addPeer({ name: "Studio", url: server.url });
	const delegate = (target: string, id: string) =>
		tool(id, "delegate_to_agent", { agent: target, task: "Count revisions", resultSchema: { type: "integer" } });
	faux.setResponses([
		fauxAssistantMessage([scriptCall("list_agents", {}, "directory")]),
		delegate("Missing", "none"),
		delegate("Paused", "busy"),
		delegate("Active", "active"),
		fauxAssistantMessage("48913"),
		fauxAssistantMessage("Checked."),
	]);
	await server.runtime.sendMessage(parent.id, { content: "Ask the team." });
	await waitFor(async () => !(await server.runtime.isChannelRunning(parent.id)) || undefined);
	const calls = expectPresent(await server.runtime.getChannelDetail(parent.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	const result = (id: string) => calls.find((t) => t.id === id)?.result;
	expect(result("directory")).toContain("Studio");
	expect(result("none")).toContain("not found");
	expect(result("busy")).toContain("paused");
	expect(result("active")).toContain("48913");
	expect(await server.db.listSubagents(parent.id)).toHaveLength(1);
});

it("enforces the parent delegation settings if disabled during model generation", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const parent = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const profile = expectPresent(await server.db.getAgent(agentId));
	await server.db.updateAgent(agentId, { enabledTools: profile.enabledTools.filter((t) => t !== "codemode") });
	await server.db.createProject({ name: "Active" });
	faux.setResponses([
		async () => {
			await server.db.updateAgent(agentId, { allowSubagents: false, allowDelegation: false });
			return fauxAssistantMessage([
				fauxToolCall("spawn_subagent", helper, { id: "reader" }),
				fauxToolCall("delegate_to_agent", { agent: "Active", task: "Read" }, { id: "delegate" }),
			]);
		},
		fauxAssistantMessage("Stopped."),
	]);
	await server.runtime.sendMessage(parent.id, { content: "Ask a helper." });
	await waitFor(async () => !(await server.runtime.isChannelRunning(parent.id)) || undefined);
	const calls = expectPresent(await server.runtime.getChannelDetail(parent.id)).messages.flatMap(
		(m) => m.toolCalls ?? [],
	);
	expect(calls).toMatchObject([
		{ id: "reader", isError: true, result: expect.stringContaining("disabled") },
		{ id: "delegate", isError: true, result: expect.stringContaining("disabled") },
	]);
	expect(await server.db.listSubagents(parent.id)).toEqual([]);
});

it("checks the nesting limit before launching a descendant", async () => {
	const { server, faux } = await startServer();
	await server.db.updateSettings({ askFirst: false });
	const parent = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve", depth: 3 });
	faux.setResponses([tool("deep", "spawn_subagent", helper), fauxAssistantMessage("Paused.")]);
	await server.runtime.sendMessage(parent.id, { content: "Delegate again." });
	await waitFor(async () => !(await server.runtime.isChannelRunning(parent.id)) || undefined);
	expect((await server.runtime.getChannelDetail(parent.id))?.messages.flatMap((m) => m.toolCalls ?? [])).toMatchObject(
		[{ isError: true, result: expect.stringContaining("nesting depth") }],
	);
	expect(await server.db.listSubagents(parent.id)).toEqual([]);
});

it("routes delegation by exact ID first and asks for IDs when workspace names collide", async () => {
	const { server, faux } = await startServer();
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: false });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const target = await db.createProject({ name: "Shared" });
	await db.createProject({ name: "SHARED" });
	const alias = await db.createProject({ name: target.id });
	await db.updateAgent(alias.id, { pinned: true });
	const delegate = (agent: string) => tool(agent, "delegate_to_agent", { agent, task: "Summarize" });
	faux.setResponses([
		delegate(target.id),
		fauxAssistantMessage("First workspace"),
		fauxAssistantMessage("Checked by ID."),
		delegate("Shared"),
		fauxAssistantMessage("Checked by name."),
		fauxAssistantMessage("Finished."),
	]);
	for (const content of ["Use ID", "Use name"]) {
		await runtime.sendMessage(parent.id, { content });
		await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
	}
	expect((await db.listSubagents(parent.id)).map((r) => r.targetAgentId)).toEqual([target.id]);
	const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
	expect(calls.find((c) => c.id === "Shared")?.result).toContain("ID");
});

it("does not redirect an approved delegation when another project takes the name", async () => {
	const { server, faux } = await startServer();
	const { db, runtime } = server;
	const profile = expectPresent(await db.getAgent(agentId));
	await db.updateAgent(agentId, { enabledTools: profile.enabledTools.filter((t) => t !== "codemode") });
	const parent = await runtime.createChannel({ agentId, approvalMode: "ask_destructive" });
	const target = await db.createProject({ name: "Editor", toolPolicy: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("delegate_to_agent", { agent: "Editor", task: "Summarize" }, { id: "confirm" }),
		]),
		fauxAssistantMessage("Checked."),
		fauxAssistantMessage("Finished."),
	]);
	await runtime.sendMessage(parent.id, { content: "Ask the editor." });
	const approval = await waitFor(async () => (await db.approvals.list({ status: "pending" }))[0]);
	expect(approval.scope).toBe(target.id);
	expect(approval.reason).toContain(target.name);
	await db.updateAgent(target.id, { name: "Original editor" });
	await db.createProject({ name: "Editor", toolPolicy: "auto_approve" });
	await runtime.decideApproval(approval.id, "allow_once");
	await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
	expect(await db.listSubagents(parent.id)).toEqual([]);
	const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
	expect(calls.find((c) => c.id === "confirm")?.isError).toBe(true);
});

it("stops delegation if its destination disappears between selection and launch", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	await db.updateSettings({ askFirst: false });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const target = await db.createProject({ name: "Editor", toolPolicy: "auto_approve" });
	const list = db.listAgents.bind(db);
	const selection = vi.spyOn(db, "listAgents").mockImplementation(async (includeHidden, tx) => {
		const agents = await list(includeHidden, tx);
		if (includeHidden && !tx) {
			selection.mockRestore();
			await db.updateAgent(target.id, { hidden: true });
		}
		return agents;
	});
	faux.setResponses([
		tool("removed", "delegate_to_agent", { agent: target.id, task: "Summarize" }),
		fauxAssistantMessage("Stopped."),
	]);
	try {
		await runtime.sendMessage(parent.id, { content: "Ask the editor." });
		await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
		const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls.find((c) => c.id === "removed")?.result).toContain(target.id);
		expect(await db.listSubagents(parent.id)).toEqual([]);
	} finally {
		selection.mockRestore();
	}
});

it("honors a standing name refusal when the caller sends a workspace ID", async () => {
	const { server, faux } = await startServer();
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: false });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const editor = await db.createProject({ name: "Editor" });
	await db.approvals.createRule({ agentId, toolName: "delegate_to_agent", scopePattern: "editor", decision: "deny" });
	faux.setResponses([
		tool("refused", "delegate_to_agent", { agent: editor.id, task: "Summarize" }),
		fauxAssistantMessage("Checked."),
		fauxAssistantMessage("Finished."),
	]);
	await runtime.sendMessage(parent.id, { content: "Ask the editor." });
	await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
	expect(await db.listSubagents(parent.id)).toEqual([]);
	expect(await db.listAuditEvents({ agentId })).toContainEqual(
		expect.objectContaining({ outcome: "refused", decision: expect.stringContaining("standing rule") }),
	);
});
