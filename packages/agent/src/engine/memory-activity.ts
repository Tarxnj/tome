import {
	createActivityChildren,
	createApplicationTransactionScope,
	type StepCommitTransaction,
	type ActivityContext,
	type ChildRunOptions,
	type DurableEngine,
	type EngineJsonValue,
	type WorkflowContext,
} from "@tome/core/engine";
import { raceWithAbort } from "@tome/spine/platform";
import { notifyObserver } from "@tome/spine/observer";
import { cloneJson } from "@tome/spine/json";
import { readChildResult, type MemoryRun } from "./memory-runs.ts";

interface Attempt {
	readonly engine: Pick<DurableEngine, "cancelRun" | "waitForRun">;
	readonly runs: ReadonlyMap<string, MemoryRun>;
	readonly run: MemoryRun;
	readonly changed: () => void;
	readonly controller: AbortController;
	readonly attempt: number;
	readonly transactionOwner: object;
	readonly heartbeat: () => void;
	readonly record?: (value: EngineJsonValue) => void;
	readonly onError: ((error: unknown) => void) | undefined;
	readonly interrupted: () => boolean;
	readonly ctx: WorkflowContext;
	readonly stepKey: string;
}

function memoryActivityChildren(
	{ engine, runs, run, controller: { signal }, ctx, stepKey, changed, interrupted }: Attempt,
	previous?: ReadonlyMap<string, string>,
) {
	return createActivityChildren(
		stepKey,
		{
			signal,
			interrupted,
			async start(key, options) {
				const { runId } = await ctx.startChild(key, options);
				const child = runs.get(runId);
				if (child?.parentRunId !== run.runId || child.parentClosePolicy !== "cancel")
					throw new Error(`Run ${runId} already has different ownership`);
				return runId;
			},
			wait<R extends EngineJsonValue>(_key: string, id: string, waitSignal: AbortSignal) {
				return readChildResult(runs, run, changed, id, () => engine.waitForRun<R>(id, waitSignal));
			},
			cancel: (id, reason) => engine.cancelRun(id, reason),
		},
		previous,
	);
}

/** In-memory execution and replay share one transaction and child lifetime per attempt. */
export function createMemoryActivity(options: Attempt, previous?: ReadonlyMap<string, string>) {
	const { stepKey, run, controller, transactionOwner, onError } = options;
	const { signal } = controller;
	let active = true;
	let committed: { value: EngineJsonValue } | undefined;
	let pending: Promise<unknown> | undefined;
	let children = previous?.size ? memoryActivityChildren(options, previous) : undefined;

	async function save<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T> {
		const control = createApplicationTransactionScope({ kind: "memory", owner: transactionOwner });
		const rollback = () => control.rollback();
		signal.addEventListener("abort", rollback, { once: true });
		try {
			if (children) {
				await children.finish();
				signal.throwIfAborted();
			}
			const raw = await raceWithAbort(fn({ kind: "memory", scope: control.scope }), signal);
			control.validate();
			if (!active) throw new Error("Activity already completed");
			signal.throwIfAborted();
			const value = raw === undefined ? null : cloneJson(raw);
			signal.removeEventListener("abort", rollback);
			control.apply();
			committed = { value };
			options.record?.(value);
			control.commit();
			return cloneJson(value) as T;
		} catch (error) {
			if (!committed) control.rollback();
			throw error;
		} finally {
			signal.removeEventListener("abort", rollback);
		}
	}

	const context: ActivityContext = {
		...(children && { restoreChildHandoffs: children.restoreChildHandoffs }),
		runId: run.runId,
		stepKey,
		attempt: options.attempt,
		signal,
		...(run.trace === undefined ? {} : { trace: run.trace }),
		heartbeat() {
			if (active) options.heartbeat();
		},
		commit<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>) {
			if (!active) return Promise.reject(new Error("Activity already completed"));
			if (pending) return Promise.reject(new Error(`Step "${stepKey}" cannot nest commit() calls`));
			if (committed) return Promise.reject(new Error(`Step "${stepKey}" already committed`));
			if (signal.aborted) return Promise.reject(signal.reason);
			// Publish the pending promise before user code can reenter commit().
			const result = Promise.withResolvers<T>();
			pending = result.promise;
			const clear = () => {
				pending = undefined;
			};
			void result.promise.then(clear, clear);
			result.resolve(save(fn));
			return result.promise;
		},
		startChild<I extends EngineJsonValue, R extends EngineJsonValue>(key: string, input: ChildRunOptions<I>) {
			if (!active || pending || committed) return Promise.reject(new Error("Activity already completed"));
			children ??= memoryActivityChildren(options, previous);
			return children.startChild<I, R>(key, input);
		},
	};
	return {
		context,
		get committed() {
			return committed;
		},
		get children() {
			return children;
		},
		async finish(retry: boolean) {
			active = false;
			const saving = pending;
			if (saving && !committed) controller.abort(new Error("Activity ended with an unawaited commit"));
			if (children) {
				await children
					.finish(retry && !committed ? "retry" : "settle")
					.catch((error: unknown) => notifyObserver(() => onError?.(error)));
			}
			if (saving) await Promise.allSettled([saving]);
		},
	};
}
