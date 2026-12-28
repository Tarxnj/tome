import type { TaskGraphView } from "@tome/agent";
import {
	PendingWorkSchema,
	PendingTaskSchema,
	readSchema,
	trySchema,
	type PendingTask,
	type PendingWait,
	type PendingWork,
} from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { timingKey } from "./step-timing.js";

const limit = 100;
const edgeLimit = 20;
const waitLimit = 8;
type Node = TaskGraphView["nodes"][number];
type Owner = { id: string; agent_id: string; profile_id: string; runtime_conversation_id: number };
type Run = {
	run_id: string;
	status: PendingTask["status"];
	updated_at: number;
	pending: number;
	last_step: string | null;
};
type Signal = { run_id: string; step_key: string; deadline_ms: number | null };
type Waiter = { waiter_run_id: string; target_run_id: string; step_key: string };
type Retry = { run_id: string; step_key: string; next_retry_at: number };
const validTime = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;

/** Read scheduler metadata only. Workflow names, keys, values and paths never cross this boundary. */
export async function pendingWork(db: TomeDb, graph: TaskGraphView): Promise<PendingWork> {
	const at = Date.now();
	const byRun = new Map(graph.nodes.map((node) => [node.runId, node]));
	const direct = new Map(graph.conversations.map((item) => [item.runId, item.conversationId]));
	const childrenByRun = new Map<string, Node[]>();
	for (const node of graph.nodes) {
		if (!node.parentRunId) continue;
		const children = childrenByRun.get(node.parentRunId) ?? [];
		children.push(node);
		childrenByRun.set(node.parentRunId, children);
	}
	// Scheduler activity children inherit an established owner; custom root inputs are never interpreted.
	const queue = graph.conversations.filter(({ runId }) => byRun.has(runId));
	const associations: typeof queue = [];
	const seen = new Set<string>();
	for (let cursor = 0; cursor < queue.length && associations.length <= limit; cursor++) {
		const item = queue[cursor];
		if (!item || seen.has(item.runId)) continue;
		seen.add(item.runId);
		associations.push(item);
		for (const child of childrenByRun.get(item.runId) ?? [])
			queue.push({ runId: child.runId, conversationId: direct.get(child.runId) ?? item.conversationId });
	}
	let truncated = associations.length > limit;
	const selected = associations.slice(0, limit);
	if (!selected.length) return { tasks: [], truncated, at };
	const read = db.sqlite.readTransaction?.bind(db.sqlite) ?? db.sqlite.transaction.bind(db.sqlite);
	return read(async (sql) => {
		const owners = await sql.all<Owner>(
			`SELECT id,agent_id,profile_id,runtime_conversation_id FROM tome_app_channels
 WHERE runtime_conversation_id IN (SELECT value FROM json_each(?))`,
			JSON.stringify([...new Set(selected.map((item) => item.conversationId))]),
		);
		const ownerByConversation = new Map(
			owners
				.filter(
					(row) =>
						trySchema(PendingTaskSchema.properties.channelId, row.id).success &&
						trySchema(PendingTaskSchema.properties.agentId, row.agent_id).success &&
						trySchema(PendingTaskSchema.properties.profileId, row.profile_id).success,
				)
				.map((row) => [row.runtime_conversation_id, row]),
		);
		const candidates = selected.flatMap((item) => {
			const owner = ownerByConversation.get(item.conversationId);
			const node = byRun.get(item.runId);
			return owner && node ? [{ node, owner }] : [];
		});
		if (candidates.length < selected.length) truncated = true;
		const ids = JSON.stringify(candidates.map(({ node }) => node.runId));
		const runs = await sql.all<Run>(
			`SELECT r.run_id,r.status,r.updated_at,
 EXISTS(SELECT 1 FROM tome_app_approvals a WHERE a.run_id=r.run_id AND a.status='pending') AS pending,
 (SELECT j.step_key FROM tome_engine_journal j WHERE j.run_id=r.run_id
 ORDER BY j.created_at DESC,j.step_key DESC LIMIT 1) AS last_step
 FROM tome_engine_runs r WHERE r.run_id IN (SELECT value FROM json_each(?))
 AND r.status IN ('queued','running','suspended','completing')`,
			ids,
		);
		const signals = await sql.all<Signal>(
			`SELECT s.run_id,s.step_key,s.deadline_ms FROM tome_engine_signal_waits s
 WHERE s.run_id IN (SELECT value FROM json_each(?))
 AND NOT EXISTS(SELECT 1 FROM tome_engine_journal j WHERE j.run_id=s.run_id AND j.step_key=s.step_key)
 ORDER BY s.run_id,s.step_key LIMIT +?`,
			ids,
			limit * waitLimit + 1,
		);
		const waiters = await sql.all<Waiter>(
			`SELECT waiter_run_id,target_run_id,step_key FROM tome_engine_waiters
 WHERE waiter_run_id IN (SELECT value FROM json_each(?))
 ORDER BY waiter_run_id,step_key,target_run_id LIMIT +?`,
			ids,
			limit * edgeLimit + 1,
		);
		const retries = await sql.all<Retry>(
			`SELECT s.run_id,s.step_key,s.next_retry_at FROM tome_engine_step_attempts s
 WHERE s.run_id IN (SELECT value FROM json_each(?)) AND s.next_retry_at IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM tome_engine_journal j WHERE j.run_id=s.run_id AND j.step_key=s.step_key)
 ORDER BY s.run_id,s.step_key LIMIT +?`,
			ids,
			limit * waitLimit + 1,
		);
		if (
			signals.length > limit * waitLimit ||
			waiters.length > limit * edgeLimit ||
			retries.length > limit * waitLimit
		)
			truncated = true;
		const runById = new Map(runs.map((run) => [run.run_id, run]));
		const visible = candidates.flatMap(({ node, owner }) => {
			const run = runById.get(node.runId);
			return run ? [{ node, owner, run }] : [];
		});
		const allowed = new Set(visible.map(({ node }) => node.runId));
		function edges(values: readonly string[]) {
			const known = [...new Set(values)].filter((id) => allowed.has(id));
			if (known.length > edgeLimit || known.length < values.length) truncated = true;
			return known.slice(0, edgeLimit).map(timingKey);
		}
		const tasks: PendingTask[] = [];
		for (const { node, owner, run } of visible) {
			const waits: PendingWait[] = [];
			const current = node.status === run.status;
			const blocks: Node["blocked"] = current ? node.blocked : [];
			const signalRows = signals.filter((row) => row.run_id === node.runId);
			const retryRows = retries.filter((row) => row.run_id === node.runId);
			const childRows = waiters.filter((row) => row.waiter_run_id === node.runId);
			if (run.pending) waits.push({ kind: "approval" });
			if (blocks.some((block) => block.kind === "signal")) {
				for (const step of new Set(signalRows.map((row) => row.step_key))) {
					const deadline = signalRows.find((row) => row.step_key === step)?.deadline_ms;
					waits.push({
						kind: "signal",
						step: timingKey(step),
						...(deadline != null && validTime(deadline) && { at: deadline }),
					});
				}
				if (!signalRows.length) waits.push({ kind: "signal" });
			}
			if (blocks.some((block) => block.kind === "children")) {
				const steps = [...new Set(childRows.map((row) => row.step_key))];
				if (!steps.length) waits.push({ kind: "children" });
				for (const step of steps) waits.push({ kind: "children", step: timingKey(step) });
			}
			if (run.status === "suspended") {
				for (const row of retryRows)
					if (validTime(row.next_retry_at))
						waits.push({ kind: "retry", step: timingKey(row.step_key), at: row.next_retry_at });
			}
			for (const block of blocks) {
				if (
					block.kind === "sleep" &&
					validTime(block.until) &&
					!signalRows.some((row) => row.deadline_ms === block.until) &&
					!retryRows.some((row) => row.next_retry_at === block.until)
				)
					waits.push({ kind: "timer", at: block.until });
				else if (block.kind === "definition") waits.push({ kind: "worker" });
				else if (block.kind === "concurrency") waits.push({ kind: "capacity" });
				else if ((block.kind === "suspended" || block.kind === "unknown") && !waits.length)
					waits.push({ kind: block.kind });
			}
			if (waits.length > waitLimit) truncated = true;
			const dependencies = blocks.flatMap((block) => (block.kind === "children" ? block.runIds : []));
			const children = visible.filter((item) => item.node.parentRunId === node.runId).map((item) => item.node.runId);
			tasks.push({
				id: timingKey(node.runId),
				channelId: owner.id,
				agentId: owner.agent_id,
				profileId: owner.profile_id,
				status: run.status,
				...(node.parentRunId && allowed.has(node.parentRunId) && { parent: timingKey(node.parentRunId) }),
				children: edges(children),
				dependencies: edges(dependencies),
				waits: waits.slice(0, waitLimit),
				...(run.last_step && { lastStep: timingKey(run.last_step) }),
				updatedAt: validTime(run.updated_at) ? run.updated_at : at,
			});
		}
		return readSchema(PendingWorkSchema, { tasks, truncated, at });
	});
}
