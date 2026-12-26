import { createMemoryActivity } from "./memory-activity.ts";
import { watchActivityDeadlines } from "@tome/core";
import type { MemoryRun } from "./memory-runs.ts";
import { notifyObserver } from "@tome/spine/observer";
import {
	extractErrorMeta,
	resolveStepOptions,
	type DurableEngine,
	type EngineJsonValue,
	type WorkflowContext,
	type ActivityHandler,
	type StepOptions,
} from "@tome/core/engine";
import { raceWithAbort } from "@tome/spine/platform";
import { copyJson } from "@tome/spine/json";

export function crashPoint(runId: string, stepKey: string) {
	return JSON.stringify([runId, stepKey]);
}

export class ReplayYield extends Error {
	constructor() {
		super("REPLAY_YIELD");
		this.name = "ReplayYield";
	}
}

type JournalEntry = { readonly activity?: string } & (
	| { readonly kind: "ok"; readonly value: EngineJsonValue }
	| { readonly kind: "err"; readonly name?: string; readonly message: string; readonly code?: string }
);

export type ReplayRun = MemoryRun & {
	readonly journal: Map<string, JournalEntry>;
	readonly waiters: Set<() => void>;
	replays: number;
};

type ReplayStep = {
	readonly activityChildren: Map<string, ReadonlyMap<string, string>>;
	readonly activity: string;
	readonly engine: Pick<DurableEngine, "cancelRun" | "waitForRun">;
	readonly run: ReplayRun;
	readonly runs: Map<string, ReplayRun>;
	readonly changed: () => void;
	readonly closeSignal: AbortSignal;
	readonly replaySignal: AbortSignal;
	readonly replayOnEveryStep: boolean;
	readonly crashAfterActivity: Set<string>;
	readonly onError: ((error: unknown) => void) | undefined;
	readonly ctx: WorkflowContext;
	readonly triggerYield: () => never;
	readonly seenThisReplay: Set<string>;
};
// Each attempt owns its child runs until the activity awaits or hands them off.
export async function performReplayActivity(
	step: ReplayStep,
	stepKey: string,
	journalKey: string,
	input: EngineJsonValue,
	handler: ActivityHandler<EngineJsonValue, unknown>,
	options: StepOptions | undefined,
	signal: AbortSignal,
) {
	const {
		engine,
		activity,
		run,
		runs,
		changed,
		closeSignal,
		replaySignal,
		replayOnEveryStep,
		crashAfterActivity,
		onError,
		ctx,
		triggerYield,
		seenThisReplay,
	} = step;
	const policy = resolveStepOptions(stepKey, options);
	const submitted = copyJson(input, { omitUndefinedProperties: true });
	let previousChildren = step.activityChildren.get(stepKey);
	for (let attempt = 1; ; attempt++) {
		signal.throwIfAborted();
		closeSignal.throwIfAborted();
		if (replaySignal.aborted) throw new ReplayYield();
		const controller = new AbortController();
		const hardController = new AbortController();
		const onAbort = () => controller.abort(signal.reason);
		const onClose = () => {
			controller.abort(closeSignal.reason);
			hardController.abort(closeSignal.reason);
		};
		const onReplayAbort = () => {
			const err = new ReplayYield();
			if (!controller.signal.aborted) controller.abort(err);
			if (!hardController.signal.aborted) hardController.abort(err);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		closeSignal.addEventListener("abort", onClose, { once: true });
		replaySignal.addEventListener("abort", onReplayAbort, { once: true });

		const deadlines = watchActivityDeadlines(
			controller,
			stepKey,
			policy.timeoutMs ?? 0,
			policy.heartbeatTimeoutMs,
			hardController,
		);
		const current = createMemoryActivity(
			{
				ctx,
				stepKey,
				attempt,
				engine,
				runs,
				run,
				changed,
				controller,
				interrupted: () => closeSignal.aborted || replaySignal.aborted,
				transactionOwner: engine,
				heartbeat: deadlines.heartbeat,
				onError,
				record(value) {
					run.journal.set(journalKey, { activity, kind: "ok", value });
				},
			},
			previousChildren,
		);
		let succeeded = false;
		let output: EngineJsonValue = null;
		let stepError: unknown;
		try {
			try {
				const invocation = Promise.resolve().then(() => {
					controller.signal.throwIfAborted();
					return handler(policy.maxAttempts === 1 ? submitted : copyJson(submitted), current.context);
				});
				const result = await raceWithAbort(invocation, hardController.signal);
				if (!current.committed) output = copyJson(result ?? null, { omitUndefinedProperties: true });
				succeeded = true;
			} catch (error) {
				stepError = error;
			} finally {
				await current.finish(!succeeded && attempt < policy.maxAttempts);
				previousChildren = current.children?.pending;
				if (previousChildren && replaySignal.aborted && !current.committed)
					step.activityChildren.set(stepKey, previousChildren);
				else step.activityChildren.delete(stepKey);
			}
		} finally {
			deadlines.close();
			signal.removeEventListener("abort", onAbort);
			closeSignal.removeEventListener("abort", onClose);
			replaySignal.removeEventListener("abort", onReplayAbort);
		}
		if (stepError instanceof ReplayYield) throw stepError;
		if (current.committed || succeeded) {
			if (current.committed && closeSignal.aborted) throw closeSignal.reason ?? stepError;
			if (!succeeded) notifyObserver(() => onError?.(stepError));
			if (crashAfterActivity.size && crashAfterActivity.delete(crashPoint(run.runId, stepKey))) triggerYield();
			const stored = current.committed ? current.committed.value : output;
			if (!current.committed) run.journal.set(journalKey, { activity, kind: "ok", value: stored });
			if (replayOnEveryStep && !run.controller.signal.aborted) triggerYield();
			return copyJson(stored, { omitUndefinedProperties: true });
		}
		if (signal.aborted || attempt >= policy.maxAttempts) {
			run.journal.set(journalKey, { activity, kind: "err", ...extractErrorMeta(stepError) });
			throw stepError;
		}
		const { children } = current;
		if (!children) continue;
		for (const childStepKey of children.keys) {
			seenThisReplay.delete(`child:${childStepKey}`);
		}
		for (const childStepKey of children.cancelled) {
			run.journal.delete(`child:${childStepKey}`);
		}
	}
}
