import type { WorkflowSignals } from "./signal-queue.ts";
import { cloneJson } from "@tome/spine/json";
import { scheduleDeadline, raceWithAbort } from "@tome/spine/platform";
import {
	prepareMemoryTerminal,
	readChildOutcome,
	type EngineJsonValue,
	type WorkflowDefinition,
	WaitCycleError,
	type RunOutcome,
	type RunTerminalParticipant,
	type TaskBlockedReason,
} from "@tome/core/engine";
import { notifyObserver } from "@tome/spine/observer";

function cloneOutcome<R extends EngineJsonValue>(outcome: RunOutcome): RunOutcome<R> {
	return readChildOutcome<R>(cloneJson(outcome));
}

export async function sleepUntil(deadline: number, signal: AbortSignal, now: () => number): Promise<void> {
	signal.throwIfAborted();
	const ready = Promise.withResolvers<void>();
	const cancel = scheduleDeadline(deadline, ready.resolve, { now });
	try {
		await raceWithAbort(ready.promise, signal);
	} finally {
		cancel();
	}
}

export type MemoryRun = {
	readonly definition: WorkflowDefinition;
	readonly input: EngineJsonValue;
	readonly signals: WorkflowSignals;
	readonly runId: string;
	readonly trace?: Readonly<Record<string, string>>;
	readonly parentRunId?: string;
	readonly parentClosePolicy?: "cancel" | "abandon";
	readonly supervision: boolean;
	readonly ownedChildren: Set<string>;
	readonly blocked: Map<string | symbol, TaskBlockedReason>;
	pendingReaders: number;
	readonly concurrencyKey?: string;
	readonly controller: AbortController;
	readonly done: PromiseWithResolvers<RunOutcome>;
	queued: boolean;
	outcome?: RunOutcome;
	cancelReason?: string;
	candidateOutcome?: RunOutcome;
	finalizing?: Promise<void>;
	finalizeTimer?: ReturnType<typeof setTimeout>;
};

export function assertMemoryRunOpen(run: MemoryRun): void {
	if (run.candidateOutcome || run.outcome) throw new Error(`Run ${run.runId} settled`);
}

export function cancelledOutcome({ cancelReason }: MemoryRun): RunOutcome {
	return cancelReason === undefined ? { status: "cancelled" } : { status: "cancelled", reason: cancelReason };
}

export function readMemoryRun<R extends EngineJsonValue>(run: MemoryRun | undefined) {
	if (!run) return undefined;
	return run.outcome === undefined ? { status: "running" as const } : cloneOutcome<R>(run.outcome);
}

export async function waitForMemoryRun<R extends EngineJsonValue>(
	runs: ReadonlyMap<string, MemoryRun>,
	id: string,
	signal?: AbortSignal,
): Promise<RunOutcome<R>> {
	const run = runs.get(id);
	if (!run) throw new Error(`Unknown run: ${id}`);
	return cloneOutcome<R>(await raceWithAbort(run.done.promise, signal));
}

// A supervised owner depends on its live children even before it returns from the workflow.
export function assertNoWaitCycle(
	runs: ReadonlyMap<string, MemoryRun>,
	waiter: string,
	targets: readonly string[],
): void {
	const visited = new Set<string>();
	for (const target of targets) {
		const pending = [target];
		while (pending.length) {
			const id = pending.pop();
			if (id === undefined || visited.has(id)) continue;
			if (id === waiter) throw new WaitCycleError(waiter, target);
			visited.add(id);
			const run = runs.get(id);
			if (!run || run.outcome) continue;
			if (run.supervision) for (const child of run.ownedChildren) pending.push(child);
			for (const reason of run.blocked.values()) {
				if (reason.kind === "children") for (const next of reason.runIds) pending.push(next);
			}
		}
	}
}

export async function memoryWait<T>(
	runs: ReadonlyMap<string, MemoryRun>,
	run: MemoryRun,
	changed: () => void,
	key: string | symbol,
	reason: TaskBlockedReason,
	work: () => Promise<T>,
): Promise<T> {
	const targets = reason.kind === "children" ? reason.runIds.map((id) => runs.get(id)) : [];
	for (const target of targets) if (target) target.pendingReaders++;
	run.blocked.set(key, reason);
	changed();
	try {
		return await work();
	} finally {
		for (const target of targets) if (target) target.pendingReaders--;
		run.blocked.delete(key);
		changed();
	}
}

// Each result reader has its own lifetime, even when two calls use the same handle.
export async function readChildResult<T>(
	runs: ReadonlyMap<string, MemoryRun>,
	run: MemoryRun,
	changed: () => void,
	id: string,
	work: () => Promise<T>,
): Promise<T> {
	assertNoWaitCycle(runs, run.runId, [id]);
	return memoryWait(runs, run, changed, Symbol(), { kind: "children", runIds: [id] }, work);
}

type Settlement = {
	runs: ReadonlyMap<string, MemoryRun>;
	participants: readonly RunTerminalParticipant[];
	closed: () => boolean;
	changed: () => void;
	onError: ((error: unknown) => void) | undefined;
	cancel: (id: string, reason: string) => Promise<unknown>;
	publish: (outcome: RunOutcome) => void;
};

export async function settleMemoryRun(run: MemoryRun, outcome: RunOutcome, host: Settlement): Promise<void> {
	if (run.outcome) return;
	if (run.finalizing) return run.finalizing;
	run.candidateOutcome ??= outcome;
	const held = run.candidateOutcome;
	const signal = run.controller.signal;
	const report = (error: unknown) => notifyObserver(() => host.onError?.(error));
	const waitForChildren = () => Promise.all([...run.ownedChildren].map((id) => host.runs.get(id)?.done.promise));
	const cancelChildren = () => {
		for (const id of run.ownedChildren)
			void host
				.cancel(id, run.cancelReason ?? (signal.aborted ? "Parent run cancelled" : "Parent run ended"))
				.catch(report);
	};
	const finish = async () => {
		try {
			if (held.status !== "completed" || signal.aborted) {
				await Promise.allSettled([...run.ownedChildren].map((id) => host.cancel(id, "Parent run ended")));
			}
			if (run.supervision) {
				signal.addEventListener("abort", cancelChildren, { once: true });
				if (signal.aborted) cancelChildren();
			}
			for (;;) {
				if (run.supervision && run.ownedChildren.size) await waitForChildren();
				const candidate = signal.aborted ? cancelledOutcome(run) : held;
				const apply = await prepareMemoryTerminal(host.participants, {
					runId: run.runId,
					workflow: run.definition.name,
					outcome: candidate,
					...(run.parentRunId === undefined ? {} : { parentRunId: run.parentRunId }),
				});
				if (signal.aborted && candidate.status !== "cancelled") continue;
				if (run.supervision && run.ownedChildren.size) continue;
				apply();
				run.outcome = candidate;
				if (!run.supervision && candidate.status === "completed") cancelChildren();
				if (run.parentRunId !== undefined) host.runs.get(run.parentRunId)?.ownedChildren.delete(run.runId);
				delete run.candidateOutcome;
				host.publish(candidate);
				return;
			}
		} catch (error) {
			report(error);
			if (host.closed()) run.done.reject(error);
			else
				run.finalizeTimer = setTimeout(() => {
					delete run.finalizeTimer;
					void settleMemoryRun(run, held, host);
				}, 25);
		} finally {
			signal.removeEventListener("abort", cancelChildren);
			delete run.finalizing;
		}
	};
	run.finalizing = Promise.resolve().then(finish);
	host.changed();
	return run.finalizing;
}

export async function cancelMemoryRun<R extends MemoryRun>(
	runs: ReadonlyMap<string, R>,
	id: string,
	reason: string | undefined,
	changed: () => void,
	complete: (run: R, outcome: RunOutcome) => Promise<void>,
): Promise<"cancelled" | "settled" | "not_found"> {
	const root = runs.get(id);
	if (!root) return "not_found";
	if (root.outcome) return "settled";
	// Traverse once, then dispatch each child's abort before its owner observes cancellation.
	const found = new Set<R>();
	const pending = [root];
	for (let next = pending.pop(); next; next = pending.pop()) {
		if (next.outcome || found.has(next)) continue;
		found.add(next);
		for (const id of next.ownedChildren) {
			const child = runs.get(id);
			if (child) pending.push(child);
		}
	}
	for (const run of [...found].reverse()) {
		const message = run === root ? reason : (reason ?? "Parent run cancelled");
		if (!run.controller.signal.aborted) {
			if (message !== undefined) run.cancelReason = message;
			run.controller.abort(new Error(message ?? `Run ${run.runId} cancelled`));
			changed();
		}
		if (!run.queued) continue;
		run.queued = false;
		void complete(run, cancelledOutcome(run));
	}
	await root.done.promise;
	return "cancelled";
}

export async function closeMemoryRuns<R extends MemoryRun>(
	runs: ReadonlyMap<string, R>,
	complete: (run: R, outcome: RunOutcome) => Promise<void>,
) {
	const active = [...runs.values()].filter((r) => r.outcome === undefined);
	// Admission inserts each owner before its children, including transactional starts.
	for (const run of active.reverse()) {
		if (run.finalizeTimer !== undefined) clearTimeout(run.finalizeTimer);
		if (!run.controller.signal.aborted) {
			run.cancelReason = "Engine closed";
			run.controller.abort(new Error("Engine closed"));
		}
		if (run.queued) {
			run.queued = false;
			void complete(run, cancelledOutcome(run));
		} else if (run.candidateOutcome !== undefined && !run.finalizing) {
			void complete(run, run.candidateOutcome);
		}
	}
	await Promise.allSettled(active.map((run) => run.done.promise));
}
