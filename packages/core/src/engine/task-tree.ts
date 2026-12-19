import { compareRecordKeys } from "./run-record.ts";
import type { EngineJsonValue, RunRecord, SignalSubscription } from "./durable-engine.ts";

/** Identifies the timer, signal, child or other condition preventing progress. */
export type TaskBlockedReason =
	| { readonly kind: "sleep"; readonly until: number }
	| { readonly kind: "signal"; readonly subscriptions: readonly SignalSubscription[] }
	| { readonly kind: "children"; readonly runIds: readonly string[] }
	| { readonly kind: "definition"; readonly workflow: string }
	| { readonly kind: "concurrency"; readonly key: string }
	| { readonly kind: "suspended" }
	| { readonly kind: "unknown" };
/** A run record with any known reasons it is waiting. */
export type TaskNode = RunRecord & {
	readonly input?: EngineJsonValue;
	readonly blocked: readonly TaskBlockedReason[];
};
/** Snapshot of a root and its owned descendants, with separate links to detached work. */
export type TaskTree = {
	readonly rootRunId: string;
	readonly missing: boolean;
	readonly nodes: readonly TaskNode[];
	/** Detached children are links at the ownership boundary, not members of the owned tree. */
	readonly detachedRunIds: readonly string[];
};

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
