import {
	runStateOf,
	taskGraph,
	taskTree,
	type RunRecord,
	type SignalSubscription,
	type TaskNode,
} from "@tome/core/engine";
import { cloneJson } from "@tome/spine/json";
import { ListenerSet, notifyObserver } from "@tome/spine/observer";
import type { SnapshotSource } from "@tome/spine/state";
import type { MemoryRun } from "./memory-runs.ts";

function record(run: MemoryRun): RunRecord {
	return {
		runId: run.runId,
		workflow: run.definition.name,
		...runStateOf(
			run.outcome ?? (run.queued ? "queued" : run.supervision && run.candidateOutcome ? "completing" : "running"),
		),
		...(run.parentRunId === undefined
			? {}
			: { parentRunId: run.parentRunId, parentClosePolicy: run.parentClosePolicy }),
		...(run.supervision ? { supervision: "drain" } : {}),
		...(run.candidateOutcome === undefined ? {} : { candidateOutcome: run.candidateOutcome }),
	};
}

export function trackSignalWait(
	run: MemoryRun,
	subscriptions: readonly SignalSubscription[],
	deadlineMs: number | undefined,
) {
	const timer = Symbol();
	const signal = Symbol();
	if (deadlineMs !== undefined) run.blocked.set(timer, { kind: "sleep", until: deadlineMs });
	if (subscriptions.length) run.blocked.set(signal, { kind: "signal", subscriptions });
	return () => {
		run.blocked.delete(signal);
		run.blocked.delete(timer);
	};
}

export function memoryObservations(
	runs: ReadonlyMap<string, MemoryRun>,
	options: {
		closed: () => boolean;
		onError: (error: unknown) => void;
	},
) {
	const listeners = new ListenerSet();
	const source = globalThis.crypto.randomUUID();
	let revision = 0;
	function subscribe(listener: () => void) {
		if (options.closed()) return () => {};
		return listeners.subscribe(listener);
	}
	function snapshot<T>(project: (nodes: TaskNode[]) => T, activeOnly: boolean): SnapshotSource<T> {
		return {
			subscribe,
			read: async (context) => {
				context.abortSignal?.throwIfAborted();
				if (options.closed()) throw new Error("Engine is closed");
				const cursor = { source, revision };
				const nodes: TaskNode[] = [];
				for (const run of runs.values()) {
					if (activeOnly && run.outcome) continue;
					const summary = record(run);
					const blocked = [...run.blocked.values()];
					if (summary.status === "completing") {
						const runIds = [...run.ownedChildren].filter((id) => !runs.get(id)?.outcome);
						blocked.push(runIds.length > 0 ? { kind: "children", runIds } : { kind: "unknown" });
					}
					if (summary.status === "queued" && run.concurrencyKey !== undefined)
						blocked.push({ kind: "concurrency", key: run.concurrencyKey });
					nodes.push({ ...summary, input: run.input, blocked });
				}
				// Copy after projection so active graphs neither expose live waiters nor copy whole prompts.
				return { cursor, retainedFrom: 0, value: cloneJson(project(nodes)) };
			},
		};
	}
	return {
		subscribe,
		changed() {
			revision++;
			for (const listener of listeners.snapshot()) notifyObserver(listener, options.onError);
		},
		clear: () => listeners.clear(),
		get(runId: string) {
			const run = runs.get(runId);
			return run ? cloneJson(record(run)) : undefined;
		},
		graph: () => snapshot(taskGraph, true),
		tree: (rootRunId: string) => snapshot((nodes) => taskTree(nodes, rootRunId), false),
	};
}
