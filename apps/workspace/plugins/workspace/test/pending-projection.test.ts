import { conversationId, type TaskGraphView } from "@tome/agent";
import { expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { pendingWork } from "../server/pending-work.js";
import { timingKey } from "../server/step-timing.js";

const { start } = useChatHost();
type Node = TaskGraphView["nodes"][number];

it("includes owned activity children, honors their direct chat association and omits unowned roots", async () => {
	const { live } = await start();
	const parent = await live.runtime.createChannel({ agentId: "agent-tome" });
	const profile = await live.db.createProfile({ name: "Secondary" });
	const restoredId = "research.notes";
	await live.db.sqlite.run("UPDATE tome_app_agents SET id=? WHERE id=?", restoredId, profile.id);
	const child = await live.runtime.createChannel({ agentId: restoredId });
	const nodes: Node[] = [
		{
			runId: "parent",
			workflow: "private-name",
			status: "suspended",
			blocked: [{ kind: "children", runIds: ["activity"] }],
		},
		{ runId: "activity", workflow: "private-name", parentRunId: "parent", status: "running", blocked: [] },
		{ runId: "child", workflow: "private-name", parentRunId: "activity", status: "suspended", blocked: [] },
		{ runId: "custom-root", workflow: "private-name", status: "suspended", blocked: [] },
	];
	for (const node of nodes)
		await live.db.sqlite.run(
			"INSERT INTO tome_engine_runs(run_id,workflow,status,input_json,created_at,updated_at) VALUES(?,?,?,'{}',0,0)",
			node.runId,
			node.workflow,
			node.status,
		);
	const report = await pendingWork(live.db, {
		rootRunIds: ["parent", "custom-root"],
		nodes,
		conversations: [
			{ runId: "parent", conversationId: conversationId(parent.runtimeConversationId) },
			{ runId: "child", conversationId: conversationId(child.runtimeConversationId) },
		],
	});
	expect(report.tasks).toHaveLength(3);
	expect(report.tasks.find((task) => task.id === timingKey("activity"))).toMatchObject({
		channelId: parent.id,
		parent: timingKey("parent"),
		children: [timingKey("child")],
	});
	expect(report.tasks.find((task) => task.id === timingKey("child"))).toMatchObject({
		channelId: child.id,
		profileId: restoredId,
		parent: timingKey("activity"),
	});
	expect(report.tasks.find((task) => task.id === timingKey("parent"))?.dependencies).toEqual([timingKey("activity")]);
	expect(report.truncated).toBe(false);
	expect(JSON.stringify(report)).not.toMatch(/private-name|custom-root/);
});

it("bounds tasks, waits and dependencies without exposing an unassociated workflow", async () => {
	const { live } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const nodes: Node[] = Array.from({ length: 102 }, (_, index) => ({
		runId: `private-run-${index}`,
		workflow: "private-workflow",
		status: "suspended",
		...(index > 0 && { parentRunId: "private-run-0" }),
		blocked:
			index === 0
				? [
						{ kind: "signal", subscriptions: [{ signal: "private-signal", key: "private-key" }] },
						{ kind: "children", runIds: Array.from({ length: 24 }, (_, child) => `private-run-${child + 1}`) },
					]
				: [],
	}));
	await live.db.sqlite.transaction(async (sql) => {
		for (const node of nodes)
			await sql.run(
				"INSERT INTO tome_engine_runs(run_id,workflow,status,input_json,created_at,updated_at) VALUES(?,?,'suspended',?,0,0)",
				node.runId,
				node.workflow,
				'{"private-payload":"/private/path"}',
			);
		for (let index = 0; index < 802; index++)
			await sql.run(
				"INSERT INTO tome_engine_signal_waits(run_id,signal,key,step_key,deadline_ms) VALUES(?,?,?,?,?)",
				"private-run-0",
				"private-signal",
				String(index),
				`private-step-${index}`,
				Date.now() + 60000,
			);
	});
	const graph: TaskGraphView = {
		rootRunIds: ["private-run-0"],
		nodes,
		conversations: nodes
			.slice(0, 101)
			.map((node) => ({ runId: node.runId, conversationId: conversationId(chat.runtimeConversationId) })),
	};
	const report = await pendingWork(live.db, graph);
	expect(report.tasks).toHaveLength(100);
	expect(report.truncated).toBe(true);
	const root = report.tasks.find((task) => task.id === timingKey("private-run-0"));
	expect(root?.children).toHaveLength(20);
	expect(root?.dependencies).toHaveLength(20);
	expect(root?.waits).toHaveLength(8);
	expect(report.tasks.some((task) => task.id === timingKey("private-run-101"))).toBe(false);
	expect(JSON.stringify(report)).not.toMatch(/private|workflow|payload|signal"\s*:/);
});

it("projects current scheduler steps, excludes closed signal waits and distinguishes deadlines from timers and retries", async () => {
	const { live } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const runId = "private-run";
	const now = Date.now();
	await live.db.sqlite.run(
		"INSERT INTO tome_engine_runs(run_id,workflow,status,input_json,created_at,updated_at) VALUES(?,'private-workflow','suspended','{}',0,-1)",
		runId,
	);
	for (const [step, deadline] of [
		["private-open", now + 60000],
		["private-closed", now + 30000],
		["private-invalid", -1],
	] as const)
		await live.db.sqlite.run(
			"INSERT INTO tome_engine_signal_waits(run_id,signal,key,step_key,deadline_ms) VALUES(?,?,?,?,?)",
			runId,
			"private-signal",
			step,
			step,
			deadline,
		);
	await live.db.sqlite.run(
		"INSERT INTO tome_engine_journal(run_id,step_key,kind,status,value_json,created_at) VALUES(?,?,'signal','completed',?,1)",
		runId,
		"private-closed",
		'{"value":"private-value"}',
	);
	await live.db.sqlite.run(
		"INSERT INTO tome_engine_step_attempts(run_id,step_key,attempts,last_error_json,next_retry_at) VALUES(?,?,1,?,?)",
		runId,
		"private-retry",
		'{"message":"private-error"}',
		now + 90000,
	);
	const node: Node = {
		runId,
		workflow: "private-workflow",
		status: "suspended",
		blocked: [
			{ kind: "signal", subscriptions: [{ signal: "private-signal", key: "private-open" }] },
			{ kind: "sleep", until: now + 60000 },
			{ kind: "sleep", until: now + 90000 },
			{ kind: "sleep", until: now + 120000 },
		],
	};
	const graph: TaskGraphView = {
		rootRunIds: [runId],
		nodes: [node],
		conversations: [{ runId, conversationId: conversationId(chat.runtimeConversationId) }],
	};
	const [task] = (await pendingWork(live.db, graph)).tasks;
	expect(task?.waits).toEqual(
		expect.arrayContaining([
			{ kind: "signal", step: timingKey("private-open"), at: now + 60000 },
			{ kind: "signal", step: timingKey("private-invalid") },
			{ kind: "retry", step: timingKey("private-retry"), at: now + 90000 },
			{ kind: "timer", at: now + 120000 },
		]),
	);
	expect(task?.waits).toHaveLength(4);
	expect(task?.lastStep).toBe(timingKey("private-closed"));
	expect(task?.updatedAt).toBeGreaterThanOrEqual(now);
	expect(JSON.stringify(task)).not.toMatch(/private|error|value/);
	await live.db.sqlite.run("UPDATE tome_engine_runs SET status='running' WHERE run_id=?", runId);
	expect((await pendingWork(live.db, graph)).tasks[0]).toMatchObject({ status: "running", waits: [] });
	await live.db.sqlite.run("UPDATE tome_engine_runs SET status='completed' WHERE run_id=?", runId);
	expect((await pendingWork(live.db, graph)).tasks).toEqual([]);
});

it("uses fixed wait categories and drops unknown owners and dependency targets", async () => {
	const { live } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const runId = "private-run";
	await live.db.sqlite.run(
		"INSERT INTO tome_engine_runs(run_id,workflow,status,input_json,created_at,updated_at) VALUES(?,'private-workflow','suspended','{}',0,0)",
		runId,
	);
	const graph = (blocked: Node["blocked"]): TaskGraphView => ({
		rootRunIds: [runId],
		nodes: [
			{ runId, workflow: "private-workflow", status: "suspended", parentRunId: "private-hidden-parent", blocked },
		],
		conversations: [
			{ runId, conversationId: conversationId(chat.runtimeConversationId) },
			{ runId: "not-in-graph", conversationId: conversationId(chat.runtimeConversationId) },
		],
	});
	for (const [block, expected] of [
		[{ kind: "definition", workflow: "private-workflow", activities: ["private-path"] }, "worker"],
		[{ kind: "concurrency", key: "private-key" }, "capacity"],
		[{ kind: "signal", subscriptions: [] }, "signal"],
		[{ kind: "children", runIds: ["private-hidden-child"] }, "children"],
		[{ kind: "suspended" }, "suspended"],
		[{ kind: "unknown" }, "unknown"],
	] as const) {
		const report = await pendingWork(live.db, graph([block]));
		expect(report.tasks[0]).toMatchObject({ waits: [{ kind: expected }], dependencies: [], children: [] });
		expect(report.tasks[0]).not.toHaveProperty("parent");
		expect(JSON.stringify(report)).not.toMatch(/private/);
	}
	await live.db.sqlite.run("UPDATE tome_app_channels SET id='/private/path' WHERE id=?", chat.id);
	expect(await pendingWork(live.db, graph([]))).toMatchObject({ tasks: [], truncated: true });
	expect((await pendingWork(live.db, { nodes: [], rootRunIds: [], conversations: [] })).tasks).toEqual([]);
});
