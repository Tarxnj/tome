import type { TaskGraphView } from "@tome/agent";
import { PendingTaskSchema, trySchema, type PendingTask, type TaskPage } from "@tome/shared";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { timingKey } from "./step-timing.js";

const taskLimit = 100;
type Node = TaskGraphView["nodes"][number];
type Owner = { id: string; agent_id: string; profile_id: string; run_id: string; status: PendingTask["status"] };
type Entry = { node: Node; owner: Owner; id: string };

function associations(graph: TaskGraphView, children: Map<string, Node[]>) {
	const direct = new Map(graph.conversations.map((item) => [item.runId, item.conversationId]));
	const byRun = new Map(graph.nodes.map((node) => [node.runId, node]));
	for (const node of graph.nodes) {
		if (!node.parentRunId) continue;
		const group = children.get(node.parentRunId) ?? [];
		group.push(node);
		children.set(node.parentRunId, group);
	}
	// An activity can inherit its parent's chat, but a direct association always wins.
	const queue = graph.conversations.filter((item) => byRun.has(item.runId));
	const owned = new Map<string, number>();
	for (let i = 0; i < queue.length; i++) {
		const item = queue[i];
		if (!item || owned.has(item.runId)) continue;
		owned.set(item.runId, item.conversationId);
		for (const child of children.get(item.runId) ?? [])
			queue.push({ runId: child.runId, conversationId: direct.get(child.runId) ?? item.conversationId });
	}
	return { byRun, owned };
}

function dependencies({ node, owner }: Entry) {
	if (node.status !== owner.status) return [];
	return node.blocked.flatMap((block) => (block.kind === "children" ? block.runIds : []));
}

export async function taskIndex(sql: SqliteExecutor, graph: TaskGraphView, page: TaskPage) {
	const children = new Map<string, Node[]>();
	const { byRun, owned } = associations(graph, children);
	const rows = owned.size
		? await sql.all<Owner>(
				`SELECT c.id,c.agent_id,c.profile_id,r.run_id,r.status FROM json_each(?) a
 JOIN tome_engine_runs r ON r.run_id=json_extract(a.value,'$[0]')
 JOIN tome_app_channels c ON c.runtime_conversation_id=json_extract(a.value,'$[1]')
 WHERE r.status IN ('queued','running','suspended','completing')`,
				JSON.stringify([...owned]),
			)
		: [];
	const counts = { queued: 0, running: 0, suspended: 0, completing: 0 };
	const known = new Map<string, Entry>();
	const props = PendingTaskSchema.properties;
	for (const owner of rows) {
		const node = byRun.get(owner.run_id);
		if (
			!node ||
			!trySchema(props.channelId, owner.id).success ||
			!trySchema(props.agentId, owner.agent_id).success ||
			!trySchema(props.profileId, owner.profile_id).success
		)
			continue;
		known.set(node.runId, { node, owner, id: timingKey(node.runId) });
		counts[owner.status]++;
	}
	const all = [...known.values()];
	const idOf = (runId: string) => known.get(runId)?.id;
	function links(entry: Entry) {
		const childIds = (children.get(entry.node.runId) ?? []).flatMap(({ runId }) => idOf(runId) ?? []);
		const blockers = [...new Set(dependencies(entry))];
		const waits = blockers.flatMap((runId) => idOf(runId) ?? []);
		return { children: childIds, dependencies: waits, missing: waits.length < blockers.length };
	}
	const source = page.related && all.find((item) => item.id === page.related);
	const matches = new Set<string>();
	if (source) {
		const edges = links(source);
		for (const id of edges.children) matches.add(id);
		for (const id of edges.dependencies) matches.add(id);
	}
	// Opaque stable ordering makes a cursor useful even if the previous task has just finished.
	const candidates = all
		.filter(
			({ id }) =>
				(!page.after || id > page.after) &&
				(!page.focus || id === page.focus) &&
				(!page.related || matches.has(id)),
		)
		.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const selected = candidates.slice(0, taskLimit);
	return {
		idOf,
		links,
		selected,
		counts,
		incomplete: known.size < owned.size,
		nextAfter: candidates.length > taskLimit ? selected.at(-1)?.id : undefined,
	};
}
