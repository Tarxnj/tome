import { compareRecordKeys, decodeRunSummary, type RunSummaryRow, type PersistedRunRecord } from "./run-record.ts";
import { decodeWaits, type WaitRow } from "./persisted-records.ts";
import type { EngineJsonValue, RunRecord, SignalSubscription } from "./durable-engine.ts";

/** Identifies the timer, signal, child or other condition preventing progress. */
export type TaskBlockedReason =
	| { readonly kind: "sleep"; readonly until: number }
	| { readonly kind: "signal"; readonly subscriptions: readonly SignalSubscription[] }
	| { readonly kind: "children"; readonly runIds: readonly string[] }
	| { readonly kind: "definition"; readonly workflow: string; readonly activities?: readonly string[] }
	| { readonly kind: "concurrency"; readonly key: string }
	| { readonly kind: "suspended" }
	| { readonly kind: "unknown" };
/** A run record with any known reasons it is waiting. */
export type TaskNode = RunRecord & {
	readonly input?: EngineJsonValue;
	readonly blocked: readonly TaskBlockedReason[];
};
/** One snapshot of all unfinished runs. Detached work and work whose parent has settled start new roots. */
export type TaskGraph = {
	readonly rootRunIds: readonly string[];
	readonly nodes: readonly (Pick<
		TaskNode,
		"runId" | "workflow" | "status" | "parentRunId" | "parentClosePolicy" | "blocked"
	> & { readonly conversationId?: number })[];
};
function association(input: EngineJsonValue | undefined) {
	if (input === null || typeof input !== "object" || Array.isArray(input) || !("conversationId" in input)) return;
	const id = input.conversationId;
	return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}
function active(record: RunRecord) {
	return record.status !== "completed" && record.status !== "failed" && record.status !== "cancelled";
}
export function taskGraph(records: readonly TaskNode[]): TaskGraph {
	const nodes = records
		.filter(active)
		.map(({ runId, workflow, status, parentRunId, parentClosePolicy, blocked, input }) => {
			const conversationId = association(input);
			return {
				runId,
				workflow,
				status,
				blocked,
				...(parentRunId !== undefined && { parentRunId }),
				...(parentClosePolicy && { parentClosePolicy }),
				...(conversationId !== undefined && { conversationId }),
			};
		})
		.sort((a, b) => compareRecordKeys(a.runId, b.runId));
	const present = new Set(nodes.map((r) => r.runId));
	const rootRunIds = nodes
		.filter((r) => !r.parentRunId || !present.has(r.parentRunId) || r.parentClosePolicy === "abandon")
		.map((r) => r.runId);
	return { nodes, rootRunIds };
}

/** Resolve scheduled wakeups, explicit waits and the implicit drain of owned children in one pass. */
export function persistedTaskNodes(
	records: readonly (RunRecord &
		Pick<PersistedRunRecord, "input" | "wakeAt" | "waitingSignals" | "waitingActivities" | "blockedKey">)[],
	waits: readonly { readonly waiter_run_id: string; readonly target_run_id: string }[],
): TaskNode[] {
	const waiting = new Map<string, Set<string>>();
	const draining = new Map<string, Set<string>>();
	function add(index: Map<string, Set<string>>, owner: string, id: string) {
		let entry = index.get(owner);
		if (!entry) {
			entry = new Set();
			index.set(owner, entry);
		}
		entry.add(id);
	}
	for (const wait of waits) add(waiting, wait.waiter_run_id, wait.target_run_id);
	for (const node of records)
		if (node.parentRunId && node.parentClosePolicy !== "abandon" && active(node))
			add(draining, node.parentRunId, node.runId);
	return records.map(({ blockedKey, ...record }) => {
		const blocked: TaskBlockedReason[] = [];
		if (record.status === "suspended" || record.status === "completing") {
			if (record.status === "suspended") {
				if (record.waitingActivities?.length)
					blocked.push({ kind: "definition", workflow: record.workflow, activities: record.waitingActivities });
				if (record.wakeAt !== undefined) blocked.push({ kind: "sleep", until: record.wakeAt });
				if (record.waitingSignals?.length) blocked.push({ kind: "signal", subscriptions: record.waitingSignals });
			}
			const children =
				record.status === "suspended"
					? waiting.get(record.runId)
					: record.supervision === "drain"
						? draining.get(record.runId)
						: undefined;
			if (children) blocked.push({ kind: "children", runIds: [...children].sort(compareRecordKeys) });
			if (!blocked.length) blocked.push({ kind: record.status === "suspended" ? "suspended" : "unknown" });
		} else if (record.status === "queued")
			blocked.push(blockedKey ? { kind: "concurrency", key: blockedKey } : { kind: "unknown" });
		return { ...record, blocked };
	});
}
/** Only the active projection crosses the database boundary. Keep prompts, outcomes and heartbeats in storage. */
export type ActiveRunRow = Pick<
	RunSummaryRow,
	"run_id" | "workflow" | "status" | "parent_run_id" | "parent_close_policy" | "supervision"
> &
	WaitRow & { conversation_id: unknown };
export function persistedTaskGraph(
	rows: readonly ActiveRunRow[],
	waits: Parameters<typeof persistedTaskNodes>[1],
): TaskGraph {
	return taskGraph(
		persistedTaskNodes(
			rows.map((row) => ({
				...decodeRunSummary({
					...row,
					completion_json: null,
					output_json: null,
					error_json: null,
					cancel_reason: null,
				}),
				input: typeof row.conversation_id === "number" ? { conversationId: row.conversation_id } : null,
				...decodeWaits(row),
			})),
			waits,
		),
	);
}
/** Snapshot of a root and its owned descendants, with separate links to detached work. */
export type TaskTree = {
	readonly rootRunId: string;
	readonly missing: boolean;
	readonly nodes: readonly TaskNode[];
	/** Detached children are links at the ownership boundary, not members of the owned tree. */
	readonly detachedRunIds: readonly string[];
};

/** A database tree query reads owned runs and links, never the payloads of detached children. */
export function persistedTaskTree(
	rootRunId: string,
	owned: readonly PersistedRunRecord[],
	edges: readonly { waiter_run_id: string; target_run_id: string; detached: number }[],
): TaskTree {
	const waits = edges.filter((link) => !link.detached);
	const tree = taskTree(persistedTaskNodes(owned, waits), rootRunId);
	if (tree.missing) return tree;
	const members = new Set(tree.nodes.map((node) => node.runId));
	const detachedRunIds = edges
		.filter((link) => link.detached && members.has(link.waiter_run_id))
		.map((link) => link.target_run_id)
		.sort(compareRecordKeys);
	return { ...tree, detachedRunIds };
}

/** Materializes the owned subtree; a purged root is an explicit missing snapshot. */
export function taskTree(records: readonly TaskNode[], rootRunId: string): TaskTree {
	const byId = new Map(records.map((record) => [record.runId, record]));
	const children = new Map<string, TaskNode[]>();
	for (const record of records) {
		if (record.parentRunId === undefined) continue;
		const list = children.get(record.parentRunId) ?? [];
		list.push(record);
		children.set(record.parentRunId, list);
	}
	const root = byId.get(rootRunId);
	if (root === undefined) return { rootRunId, missing: true, nodes: [], detachedRunIds: [] };
	const nodes: TaskNode[] = [];
	const detached = new Set<string>();
	const seen = new Set<string>();
	const pending = [root];
	while (pending.length > 0) {
		const next = pending.pop();
		if (next === undefined || seen.has(next.runId)) continue;
		seen.add(next.runId);
		nodes.push(next);
		for (const child of children.get(next.runId) ?? []) {
			if (child.parentClosePolicy === "abandon") detached.add(child.runId);
			else pending.push(child);
		}
	}
	nodes.sort((left, right) => compareRecordKeys(left.runId, right.runId));
	return { rootRunId, missing: false, nodes, detachedRunIds: [...detached].sort(compareRecordKeys) };
}
