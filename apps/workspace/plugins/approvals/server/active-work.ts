import type { TaskGraphView } from "@tome/agent";
import type { ActiveWork } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";

type Node = TaskGraphView["nodes"][number];
function currentState(nodes: Node[]): ActiveWork["state"] {
	if (nodes.some((n) => n.status === "running" && n.blocked.length === 0)) return "running";
	if (nodes.some((n) => n.blocked.some((b) => b.kind === "definition"))) return "worker";
	if (nodes.some((n) => n.blocked.some((b) => b.kind === "concurrency"))) return "capacity";
	if (nodes.some((n) => n.status === "queued")) return "queued";
	if (nodes.some((n) => n.blocked.some((b) => b.kind === "children"))) return "children";
	if (nodes.some((n) => n.blocked.some((b) => b.kind === "sleep"))) return "timer";
	return nodes.some((n) => n.status === "completing") ? "finishing" : "waiting";
}

/** Only owner-visible conversations are projected. Omit arbitrary workflows, inputs, outputs and signal keys. */
export async function activeWork(
	db: TomeDb,
	graph: TaskGraphView & { activityByRun?: ReadonlyMap<string, Pick<ActiveWork, "runningTools" | "phase">> },
	filter: string | null,
): Promise<ActiveWork[]> {
	const byRun = new Map(graph.nodes.map((n) => [n.runId, n]));
	const tasks = new Map<number, Node[]>();
	for (const { runId, conversationId } of graph.conversations) {
		const node = byRun.get(runId);
		if (!node) continue;
		const group = tasks.get(conversationId) ?? [];
		group.push(node);
		tasks.set(conversationId, group);
	}
	if (!tasks.size) return [];
	const rows = await db.sqlite.all<{
		id: string;
		agent_id: string;
		profile_id: string;
		runtime_conversation_id: number;
		parent_channel_id: string | null;
		pending: number;
		steering: number;
		followUps: number;
	}>(
		`SELECT c.id,c.agent_id,c.profile_id,c.runtime_conversation_id,c.parent_channel_id,
 EXISTS (SELECT 1 FROM tome_app_approvals a WHERE a.channel_id=c.id AND a.status='pending') AS pending,
 count(s.id) FILTER (WHERE s.delivery='steer') AS steering,
 count(s.id) FILTER (WHERE s.delivery='followUp') AS followUps
 FROM tome_app_channels c
 LEFT JOIN tome_submissions s ON s.conversation_id=c.runtime_conversation_id
 AND s.status='queued' AND s.type='input' AND s.entry_id IS NULL
 WHERE c.runtime_conversation_id IN (SELECT value FROM json_each(?))
 AND (? IS NULL OR c.agent_id=? OR c.profile_id=?)
 GROUP BY c.id
 ORDER BY pending DESC,c.updated_at DESC,c.id`,
		JSON.stringify([...tasks.keys()]),
		filter,
		filter,
		filter,
	);
	const allowed = new Set(rows.map((row) => row.id));
	const result: ActiveWork[] = [];
	for (const row of rows) {
		const group = tasks.get(row.runtime_conversation_id);
		if (!group) continue;
		const parent = row.parent_channel_id;
		const state = row.pending ? "approval" : currentState(group);
		let runningTools = 0;
		let phase: ActiveWork["phase"];
		if (state === "running" || state === "timer" || state === "children" || state === "waiting") {
			for (const node of group) {
				const live = graph.activityByRun?.get(node.runId);
				if (!live) continue;
				if (state === "running") runningTools += live.runningTools ?? 0;
				if (!phase || phase === "compacting") phase = live.phase ?? phase;
			}
		}
		let wakeAt: number | undefined;
		if (state === "timer") {
			for (const { blocked } of group) {
				for (const wait of blocked) {
					if (wait.kind === "sleep" && (wakeAt === undefined || wait.until < wakeAt)) wakeAt = wait.until;
				}
			}
		}
		result.push({
			channelId: row.id,
			agentId: row.agent_id,
			profileId: row.profile_id,
			parentChannelId: parent && allowed.has(parent) ? parent : null,
			tasks: group.length,
			...(runningTools ? { runningTools } : phase && { phase }),
			state,
			steering: row.steering,
			followUps: row.followUps,
			...(wakeAt !== undefined && { wakeAt }),
		});
	}
	return result;
}
