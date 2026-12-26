import { parseJson } from "@tome/spine/json";
import type { PersistedJournalRow } from "./persisted-records.ts";
import { readRunOptions } from "./run-record.ts";
import { extractErrorMeta } from "./execution-errors.ts";
import type {
	ActivityContext,
	ChildRunHandle,
	ChildRunOptions,
	DurableEngine,
	EngineJsonValue,
	RunOutcome,
} from "./durable-engine.ts";

/** Storage and scheduling operations for the children of a single activity attempt. */
export interface ActivityChildOwner {
	readonly signal: AbortSignal;
	/** Stop local waits without cancelling durable work during worker shutdown, replay or lost ownership. */
	interrupted(): boolean;
	/** Admit a child or return the ID recorded for this key. Reject attempts to claim another parent's run. */
	start(key: string, options: ChildRunOptions): Promise<string>;
	wait<R extends EngineJsonValue>(key: string, runId: string, signal: AbortSignal): Promise<RunOutcome<R>>;
	cancel: DurableEngine["cancelRun"];
}

/** Keep admission keys for replay and invalidate only the cancelled ones before a retry. */
export interface ActivityChildren {
	readonly keys: ReadonlySet<string>;
	readonly cancelled: ReadonlySet<string>;
	/** Stable step keys and child IDs to reattach during an in-memory retry. */
	readonly pending: ReadonlyMap<string, string>;
	readonly startChild: NonNullable<ActivityContext["startChild"]>;
	readonly restoreChildHandoffs: NonNullable<ActivityContext["restoreChildHandoffs"]>;
	/** Stop unclaimed children on exit. Retain existing admissions for a retry under the same key. */
	finish(next?: "retry" | "settle"): Promise<void>;
}

/** Index unresolved activity children once per run pass, including a normal worker restart. */
export function recordedActivityChildren(
	journal: ReadonlyMap<string, Pick<PersistedJournalRow<number>, "kind" | "status" | "value_json">>,
): ReadonlyMap<string, ReadonlyMap<string, string>> {
	const recorded = new Map<string, Map<string, string>>();
	const prefix = "child:activity:";
	for (const [key, entry] of journal) {
		if (entry.kind !== "activity_child" || entry.status !== "ok") continue;
		const parts = key.startsWith(prefix) && parseJson(key.slice(prefix.length));
		if (!Array.isArray(parts) || parts.length !== 2 || typeof parts[0] !== "string" || typeof parts[1] !== "string")
			throw new Error("Invalid activity child receipt");
		const [stepKey] = parts;
		if (journal.has(`step:${stepKey}`)) continue;
		const children = recorded.get(stepKey) ?? new Map<string, string>();
		children.set(key.slice("child:".length), parseJson(entry.value_json, "string"));
		recorded.set(stepKey, children);
	}
	return recorded;
}

/** Track activity-owned work until the result is consumed or the workflow takes over the wait. */
export function createActivityChildren(
	stepKey: string,
	owner: ActivityChildOwner,
	previous?: ReadonlyMap<string, string>,
): ActivityChildren {
	const { signal } = owner;
	const keys = new Set<string>();
	const pending = new Map(previous);
	const unclaimed = previous && new Set(previous.values());
	const children = new Map<string, { released: boolean; cancelled: boolean; cancellation?: Promise<void> }>();
	const cancelled = new Set<string>();
	const starting = new Set<Promise<unknown>>();
	const releases = new Set<(retry: boolean) => Promise<void>>();
	let finished: Promise<void> | undefined;
	async function open<I extends EngineJsonValue, R extends EngineJsonValue>(
		key: string,
		request: ChildRunOptions<I>,
	): Promise<ChildRunHandle<R>> {
		signal.throwIfAborted();
		if (finished) throw new Error("Activity already completed");
		const options = readRunOptions(request);
		if (options.parentClosePolicy !== undefined && options.parentClosePolicy !== "cancel")
			throw new Error("Activity children must be owned");
		const childKey = `activity:${JSON.stringify([stepKey, key])}`;
		keys.add(childKey);
		const recorded = previous?.get(childKey);
		if (recorded !== undefined) options.runId = recorded;
		const runId = await owner.start(childKey, options);
		pending.set(childKey, runId);
		const waiter = new AbortController();
		// One run can be reached through different journal keys.
		const state = children.get(runId) ?? { released: false, cancelled: false };
		children.set(runId, state);
		let result: Promise<RunOutcome<R>> | undefined;
		function cancel(reason?: string, explicit = false) {
			state.cancellation ??= owner.cancel(runId, reason).then((status) => {
				state.cancelled = status === "cancelled" || explicit;
				state.released = true;
			});
			return state.cancellation;
		}
		function stop() {
			if (state.cancellation) return state.cancellation;
			if (state.released || owner.interrupted()) return;
			return cancel(
				signal.aborted ? extractErrorMeta(signal.reason).message : "Activity completed without awaiting child",
			);
		}
		function abort() {
			// Cleanup awaits the same cancellation, including any storage error.
			void stop()?.catch(() => undefined);
		}
		if (signal.aborted) abort();
		else signal.addEventListener("abort", abort, { once: true });
		releases.add(async (retry) => {
			signal.removeEventListener("abort", abort);
			try {
				if (!retry || signal.aborted) await stop();
				else if (state.cancellation) await state.cancellation;
			} finally {
				waiter.abort();
				if (result) await Promise.allSettled([result]);
			}
		});
		return {
			runId,
			handoff() {
				state.released = true;
				waiter.abort();
			},
			result() {
				if (result) return result;
				if (finished) return Promise.reject(new Error("Activity already completed"));
				result = owner.wait<R>(childKey, runId, AbortSignal.any([signal, waiter.signal])).then(
					(outcome) => {
						state.released = true;
						return outcome;
					},
					async (error: unknown) => {
						if (signal.aborted) await stop();
						throw error;
					},
				);
				// finish collects a result even when the caller drops its promise.
				void result.catch(() => undefined);
				return result;
			},
			async cancel(reason?: string) {
				if (finished) throw new Error("Activity already completed");
				await cancel(reason, true);
			},
		};
	}
	return {
		keys,
		cancelled,
		pending,
		restoreChildHandoffs(runIds) {
			if (finished) throw new Error("Activity already completed");
			signal.throwIfAborted();
			for (const id of runIds) unclaimed?.delete(id);
		},
		startChild<I extends EngineJsonValue, R extends EngineJsonValue>(key: string, options: ChildRunOptions<I>) {
			const opening = open<I, R>(key, options);
			starting.add(opening);
			const done = () => starting.delete(opening);
			void opening.then(done, done);
			return opening;
		},
		finish(next) {
			finished ??= Promise.resolve().then(async () => {
				const retry = next === "retry";
				if (starting.size) await Promise.allSettled(starting);
				const closing: Promise<unknown>[] = [...releases].map((release) => release(retry));
				if (!retry && unclaimed && !owner.interrupted()) {
					for (const runId of unclaimed) {
						if (!children.has(runId))
							closing.push(owner.cancel(runId, "Activity completed without awaiting child"));
					}
				}
				const closed = await Promise.allSettled(closing);
				for (const [key, id] of pending) {
					if (!children.get(id)?.cancelled) continue;
					cancelled.add(key);
					pending.delete(key);
				}
				const failed = closed.find((r) => r.status === "rejected");
				if (failed) throw failed.reason;
			});
			return finished;
		},
	};
}
