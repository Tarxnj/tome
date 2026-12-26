import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { wrapTool, defineExtension, conversationId, type TaskGraphView } from "@tome/agent";
import { activeWork } from "../server/active-work.js";
import { it, expect } from "vitest";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
it("reports waiting conversations across profiles without sending prompts or approval arguments", async () => {
	const { server, faux, api } = await startServer();
	const profile = await server.db.createProfile({ name: "Research", enabledTools: ["read", "write"] });
	const ids = [DEFAULT_AGENT_ID, profile.id];
	const pending: string[] = [];
	for (const agentId of ids) {
		const chat = await server.runtime.createChannel({ agentId, approvalMode: "ask_always" });
		faux.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("write", { path: "report.md", content: "do not expose" }, { id: "write" })],
				{ stopReason: "toolUse" },
			),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Save the report" });
		const item = await waitFor(
			async () => (await server.db.approvals.list({ channelId: chat.id, status: "pending" }))[0],
		);
		pending.push(item.id);
		if (agentId === DEFAULT_AGENT_ID) {
			const input = { content: "Private correction.", delivery: "steer" as const, requestId: "count-once" };
			await server.runtime.sendMessage(chat.id, input);
			await server.runtime.sendMessage(chat.id, input);
			await server.runtime.sendMessage(chat.id, { content: "Private next turn.", delivery: "followUp" });
		}
	}
	expect((await fetch(`${server.url}/api/activity/tasks`)).status).toBe(401);
	const all = await api("/api/activity/tasks");
	expect(all.status).toBe(200);
	expect(all.data).toHaveLength(2);
	expect(JSON.stringify(all.data)).not.toMatch(/do not expose|Private|Save the report|report\.md|prompt|runId/);
	for (const agentId of ids) {
		const one = await api(`/api/activity/tasks?agentId=${agentId}`);
		expect(one.data).toEqual([
			expect.objectContaining({
				agentId,
				state: "approval",
				steering: Number(agentId === DEFAULT_AGENT_ID),
				followUps: Number(agentId === DEFAULT_AGENT_ID),
			}),
		]);
	}
	expect((await api("/api/activity/tasks?agentId=no-such-agent")).data).toEqual([]);
	faux.setResponses([fauxAssistantMessage("Aborted."), fauxAssistantMessage("Aborted.")]);
	for (const id of pending) await server.runtime.decideApproval(id, "deny");
	await expect.poll(async () => (await api("/api/activity/tasks")).data).toEqual([]);
});

it("keeps finished project work in the history of the profile that ran it", async () => {
	const { server, faux, api } = await startServer();
	const profile = await server.db.createProfile({ name: "Editor", enabledTools: ["write"] });
	const project = await server.db.createProject({
		name: "Notebook",
		projectMachine: "",
		ownerProfileId: DEFAULT_AGENT_ID,
		enabledTools: ["write"],
	});
	const chat = await server.runtime.createChannel({
		agentId: project.id,
		profileId: profile.id,
		approvalMode: "ask_always",
	});
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "notes.txt", content: "Draft" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Saved."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Save the notes." });
	const pending = await waitFor(async () => (await server.db.approvals.list({ channelId: chat.id }))[0]);
	const tasks = async () => (await api(`/api/activity/tasks?agentId=${profile.id}`)).data;
	expect(await tasks()).toMatchObject([{ channelId: chat.id, agentId: project.id, state: "approval" }]);
	await server.runtime.decideApproval(pending.id, "allow_once");
	await expect.poll(tasks).toEqual([]);

	const history = async (id: string) => (await api(`/api/audit?agentId=${id}`)).data;
	const events = await history(project.id);
	expect(events).toContainEqual(expect.objectContaining({ channelId: chat.id, decision: "Completed" }));
	expect(await history(DEFAULT_AGENT_ID)).toEqual([]);
	expect(await history(profile.id)).toEqual(events);
});

it("groups multiple runs, labels each kind of wait and drops hidden parents", async () => {
	const { server } = await startServer();
	const profile = await server.db.createProfile({ name: "Verifier" });
	const parent = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const child = await server.runtime.createChannel({
		agentId: profile.id,
		parentChannelId: parent.id,
		startedBy: "subagent",
	});
	const owner = {
		runId: "owner",
		workflow: "chat",
		status: "suspended",
		blocked: [{ kind: "children", runIds: ["helper"] }],
	} as const;
	const wakeAt = Date.now() + 1000;
	const helper = {
		runId: "helper",
		parentRunId: "owner",
		workflow: "chat",
		status: "suspended",
		blocked: [{ kind: "sleep", until: wakeAt }],
	} as const;
	const view: TaskGraphView = {
		rootRunIds: ["owner"],
		nodes: [owner, helper],
		conversations: [
			{ runId: "owner", conversationId: conversationId(parent.runtimeConversationId) },
			{ runId: "helper", conversationId: conversationId(child.runtimeConversationId) },
		],
	};
	const all = await activeWork(server.db, view, null);
	expect(all).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ channelId: parent.id, state: "children" }),
			expect.objectContaining({ channelId: child.id, parentChannelId: parent.id, state: "timer", wakeAt }),
		]),
	);
	expect(await activeWork(server.db, view, profile.id)).toEqual([
		expect.objectContaining({ channelId: child.id, parentChannelId: null }),
	]);
	for (const [status, state] of [
		["queued", "queued"],
		["suspended", "waiting"],
		["completing", "finishing"],
		["running", "running"],
	] as const) {
		expect(await activeWork(server.db, { ...view, nodes: [{ ...owner, status, blocked: [] }] }, null)).toEqual([
			expect.objectContaining({ state }),
		]);
	}
	for (const [state, node] of [
		["worker", { ...owner, blocked: [{ kind: "definition", workflow: "internal", activities: ["sensitive_name"] }] }],
		["capacity", { ...owner, status: "queued", blocked: [{ kind: "concurrency", key: "sensitive_name" }] }],
	] as const) {
		const only = await activeWork(server.db, { ...view, nodes: [node] }, null);
		expect(only).toEqual([expect.objectContaining({ state })]);
		expect(JSON.stringify(only)).not.toMatch(/sensitive_name|internal/);
	}
	const nested = { ...helper, runId: "other", status: "running", blocked: [] } as const;
	const rows = await activeWork(
		server.db,
		{
			...view,
			nodes: [...view.nodes, nested],
			conversations: [
				...view.conversations,
				{ runId: "other", conversationId: conversationId(child.runtimeConversationId) },
			],
		},
		profile.id,
	);
	expect(rows).toEqual([expect.objectContaining({ state: "running", tasks: 2 })]);
	expect(rows[0]).not.toHaveProperty("wakeAt");
});

it.each(["direct", "nested", "parallel"])(
	"counts a %s tool only while it runs and keeps the call private",
	async (mode) => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const count = mode === "parallel" ? 2 : 1;
		let started = 0;
		const pauseRead = wrapTool("read", (original) => ({
			...original,
			async execute() {
				if (++started === count) entered.resolve();
				await release.promise;
				return { output: [{ type: "text" as const, text: "private result" }] };
			},
		}));
		const { server, faux, api } = await startServer(false, {
			extensions: [defineExtension({ name: "records", wraps: [pauseRead] })],
		});
		const chat = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID, approvalMode: "auto_approve" });
		const args = { path: "private argument.txt" };
		const call =
			mode === "nested" ? scriptCall("read", args, "outer") : fauxToolCall("read", args, { id: "tool-id" });
		const calls = count === 2 ? [call, fauxToolCall("read", { path: "second.txt" }, { id: "tool-id-2" })] : [call];
		faux.setResponses([fauxAssistantMessage(calls, { stopReason: "toolUse" }), fauxAssistantMessage("Finished.")]);
		try {
			await server.runtime.sendMessage(chat.id, { content: "Get records" });
			await entered.promise;
			const { data } = await api("/api/activity/tasks");
			expect(data).toMatchObject([
				{ channelId: chat.id, state: "running", tasks: mode === "nested" ? 2 : 1, runningTools: count },
			]);
			expect(JSON.stringify(data)).not.toMatch(/private|second\.txt|tool-id|Get records|codemode/);
		} finally {
			release.resolve();
		}
		await expect.poll(async () => (await api("/api/activity/tasks")).data).toEqual([]);
	},
);
