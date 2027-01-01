import { conversationId, type TaskGraphView } from "@tome/agent";
import { expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { pendingWork } from "../server/pending-work.js";
import { timingKey } from "../server/step-timing.js";

const { start } = useChatHost();
type Node = TaskGraphView["nodes"][number];

it("reports no bytes for a missing WAL and omits sizes for a non-file", async () => {
	const { live } = await start();
	const { sqlite, dataDir: dbPath } = live.db;
	const report = await pendingWork({ sqlite, dbPath }, { rootRunIds: [], nodes: [], conversations: [] });
	expect(report.summary?.walBytes).toBe(0);
	expect(report.summary).not.toHaveProperty("databaseBytes");
	expect(report.tasks).toEqual([]);
});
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

it("pages a large task graph, follows inherited owners and bounds wait metadata", async () => {
	const { live } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const deadline = Date.now() + 1800000;
	const nodes: Node[] = Array.from({ length: 102 }, (_, index) => ({
		runId: `private-run-${index}`,
		workflow: "private-workflow",
		status: "suspended",
		...(index > 0 && { parentRunId: "private-run-0" }),
		blocked:
			index === 0
				? [
						{ kind: "signal", subscriptions: [{ signal: "private-signal", key: "private-key" }] },
						{ kind: "sleep", until: deadline },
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
				`private-step-${String(index).padStart(3, "0")}`,
				index === 801 ? deadline : Date.now() + 60000,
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
	expect(root?.nextWait).toBe("8");
	const focus = timingKey("private-run-0");
	const next = await pendingWork(live.db, graph, { focus, waitFrom: "8" });
	expect(next.tasks[0]?.waits).toHaveLength(8);
	expect(next.tasks[0]?.nextWait).toBe("16");
	const combined = [...(root?.waits ?? []), ...(next.tasks[0]?.waits ?? [])].map((wait) => wait.step);
	expect(new Set(combined).size).toBe(16);
	const last = await pendingWork(live.db, graph, { focus, waitFrom: "800" });
	expect(last.tasks[0]?.waits[1]?.at).toBe(deadline);
	expect(last.tasks[0]?.waits.map((w) => w.kind)).toEqual(["signal", "signal", "children"]);
	expect(last.tasks[0]?.nextWait).toBeUndefined();
	expect(JSON.stringify(last)).not.toContain("private-");
	const expired = await pendingWork(live.db, graph, { focus, waitFrom: "850" });
	expect(expired.tasks[0]?.waits).toEqual([]);
	expect(expired.tasks[0]?.nextWait).toBeUndefined();
	expect(root?.hasMoreLinks).toBe(true);
	expect(report.summary.suspended).toBe(102);
	expect(report.summary.databaseBytes).toBeGreaterThan(0);
	const after = report.nextAfter;
	if (!after) throw Error("Missing task cursor");
	const second = await pendingWork(live.db, graph, { after });
	expect(second.tasks).toHaveLength(2);
	expect(second.nextAfter).toBeUndefined();
	expect(new Set([...report.tasks, ...second.tasks].map((task) => task.id))).toEqual(
		new Set(nodes.map((node) => timingKey(node.runId))),
	);
	const related = await pendingWork(live.db, graph, { related: timingKey("private-run-0") });
	expect(related.tasks).toHaveLength(100);
	expect(related.tasks.some((item) => item.id === timingKey("private-run-0"))).toBe(false);
	const child = await pendingWork(live.db, graph, { focus: timingKey("private-run-101") });
	expect(child.tasks.map((task) => task.channelId)).toEqual([chat.id]);
	const ended = nodes.find((node) => timingKey(node.runId) === after);
	await live.db.sqlite.run("UPDATE tome_engine_runs SET status='completed' WHERE run_id=?", ended?.runId ?? "");
	const again = await pendingWork(live.db, graph, { after });
	expect(again.tasks).toEqual(second.tasks);
	expect((await pendingWork(live.db, graph, { focus: after })).tasks).toEqual([]);
	expect(JSON.stringify(report)).not.toMatch(/private|workflow|payload|signal"\s*:/);
});

it("pages a growing step journal by insertion order without returning arguments or error text", async () => {
	const { live } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const runId = "private-run";
	await live.db.sqlite.run(
		"INSERT INTO tome_engine_runs(run_id,workflow,status,input_json,created_at,updated_at) VALUES(?,'private-workflow','suspended','{}',0,0)",
		runId,
	);
	const graph: TaskGraphView = {
		rootRunIds: [runId],
		nodes: [{ runId, workflow: "private-workflow", status: "suspended", blocked: [] }],
		conversations: [{ runId, conversationId: conversationId(chat.runtimeConversationId) }],
	};
	const append = (n: number) =>
		live.db.sqlite.run(
			"INSERT INTO tome_engine_journal(run_id,step_key,kind,activity,status,value_json,created_at) VALUES(?,?,'step',?,?,'\"private-message\"',1)",
			runId,
			`private-${n}`,
			n === 1 ? "turn.callModel" : "private-step",
			n === 2 ? "err" : "ok",
		);
	for (let i = 1; i <= 25; i++) await append(i);
	const focus = timingKey(runId);
	const first = (await pendingWork(live.db, graph, { focus })).tasks[0]?.journal;
	expect(first?.entries).toHaveLength(20);
	expect(first?.entries[0]?.id).toBe(timingKey("private-25"));
	expect(first?.nextBefore).toBeTruthy();
	await append(26);
	const last = (await pendingWork(live.db, graph, { focus, stepBefore: String(first?.nextBefore) })).tasks[0]?.journal;
	expect(last?.entries).toHaveLength(5);
	expect(last?.nextBefore).toBeUndefined();
	expect(last?.entries.at(-1)).toMatchObject({ activity: "Model", at: 1, id: timingKey("private-1"), outcome: "ok" });
	expect(last?.entries.at(-2)).toMatchObject({ activity: "Agent step", outcome: "error" });
	expect(JSON.stringify([first, last])).not.toMatch(/private/);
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
