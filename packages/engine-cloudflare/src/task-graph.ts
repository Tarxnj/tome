import { persistedTaskNodes, taskGraph, type TaskGraph, type RunRecord } from "@tome/core/engine";
import { raceWithAbort, randomUUID } from "@tome/spine/platform";
import type { SnapshotSource } from "@tome/spine/state";
import type { CloudflareInstanceStatus } from "./workflow-bindings.ts";
import type { CoordinatedTask } from "./conversation-ownership.ts";

type ActiveTask = RunRecord & { readonly input: { conversationId: number } | null };

function node(task: CoordinatedTask, state: CloudflareInstanceStatus["status"] | undefined): ActiveTask | undefined {
	if (!state || state === "complete" || state === "terminated" || state === "errored") return;
	const { closing, conversationId, ...run } = task;
	const suspended = state === "waiting" || state === "waitingForPause" || state === "paused";
	return {
		...run,
		// A sealed coordinator waits for owned children to finish or terminate before removing the parent.
		...(closing && { supervision: "drain" }),
		input: conversationId !== undefined ? { conversationId } : null,
		status: closing
			? "completing"
			: suspended
				? "suspended"
				: state === "queued" || state === "unknown"
					? "queued"
					: "running",
	};
}
/** Cloud instances expose lifecycle states, not their internal signal keys. Query at most eight at once. */
export function workflowGraph(
	list: () => Promise<readonly CoordinatedTask[]>,
	status: (id: string) => Promise<CloudflareInstanceStatus["status"] | undefined>,
	shutdown: AbortSignal,
): SnapshotSource<TaskGraph> {
	const source = randomUUID();
	let prior: string | undefined,
		revision = 0;
	const read: SnapshotSource<TaskGraph>["read"] = async (ctx) => {
		const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, shutdown]) : shutdown;
		signal.throwIfAborted();
		const tasks = await raceWithAbort(list(), signal);
		const nodes: ActiveTask[] = [];
		for (let i = 0; i < tasks.length; i += 8) {
			signal.throwIfAborted();
			const current = await raceWithAbort(
				Promise.all(tasks.slice(i, i + 8).map(async (task) => node(task, await status(task.runId)))),
				signal,
			);
			for (const task of current) if (task) nodes.push(task);
		}
		const value = taskGraph(persistedTaskNodes(nodes, []));
		const next = JSON.stringify(value);
		if (prior !== next) {
			revision++;
			prior = next;
		}
		return { cursor: { source, revision }, retainedFrom: 0, value };
	};
	return {
		read,
		async position(context) {
			const { cursor, retainedFrom } = await read(context);
			return { cursor, retainedFrom };
		},
	};
}
