import { cloneJson, jsonEqual } from "@tome/kit/json";
import type {
	ActivityContext,
	ActivityMap,
	EngineJsonValue,
	RunOutcome,
	SignalSubscription,
	SignalWake,
	StepOptions,
	WorkflowContext,
	WorkflowDefinition,
} from "./durable-engine.ts";
import type { SignalValidator } from "./signal-validation.ts";

/** Persisted task state discriminated by its phase name. */
export type CheckpointPhase = { readonly phase: string } & { readonly [key: string]: EngineJsonValue };

/** What caused a task to resume after waiting. */
export type CheckpointTaskWake =
	| SignalWake
	| {
			readonly kind: "children";
			readonly outcomes: readonly { readonly runId: string; readonly outcome: RunOutcome }[];
	  };

/** A handler's decision to advance, wait or finish. */
export type CheckpointTransition<C extends CheckpointPhase, R extends EngineJsonValue> =
	| {
			readonly status: "running";
			readonly checkpoint: C;
			/** Report work outside the checkpoint or an expected repeat to readers of the journal. */
			readonly progress?: "external" | "intentional-repeat";
	  }
	| {
			readonly status: "sleeping";
			readonly checkpoint: C;
			readonly until?: number;
			readonly signals?: readonly SignalSubscription[];
	  }
	| {
			readonly status: "waiting";
			readonly checkpoint: C;
			readonly runIds: readonly string[];
			readonly policy?: "allSettled" | "any";
	  }
	| { readonly status: "completed"; readonly result: R }
	| { readonly status: "failed"; readonly error: string; readonly code?: string };

/** Task input and current phase data available to a checkpoint handler. */
export type CheckpointPhaseContext<I extends EngineJsonValue, C extends CheckpointPhase> = {
	readonly runId: string;
	readonly stepIndex: number;
	readonly input: I;
	readonly checkpoint: C;
	readonly wake?: CheckpointTaskWake;
	readonly signal: AbortSignal;
	readonly activity: ActivityContext;
};

/** Map every phase name to a handler narrowed to that phase's state. */
export type CheckpointPhaseHandlers<I extends EngineJsonValue, C extends CheckpointPhase, R extends EngineJsonValue> = {
	readonly [P in C["phase"]]: (
		context: CheckpointPhaseContext<I, Extract<C, { readonly phase: P }>>,
	) => Promise<CheckpointTransition<C, R>>;
};

/** Describe the starting state and handlers for a resumable task. */
export type CheckpointTaskDefinition<
	I extends EngineJsonValue = EngineJsonValue,
	C extends CheckpointPhase = CheckpointPhase,
	R extends EngineJsonValue = EngineJsonValue,
> = {
	readonly name: string;
	readonly version?: number;
	readonly supervision?: WorkflowDefinition["supervision"];
	readonly signals?: readonly SignalValidator[];
	readonly stepOptions?: StepOptions;
	/** Fail an unmarked running transition that leaves its state unchanged. Defaults to continuing the task. */
	readonly onNoProgress?: "continue" | "fail";
	initial(input: I): C;
	readonly phases: CheckpointPhaseHandlers<I, C, R>;
	abort?(context: {
		readonly runId: string;
		readonly input: I;
		readonly checkpoint: C;
		readonly signal: AbortSignal;
		readonly activity: ActivityContext;
	}): Promise<void>;
};

/** Workflow and host callbacks generated from a checkpoint definition. */
export type CompiledCheckpointTask<
	I extends EngineJsonValue = EngineJsonValue,
	R extends EngineJsonValue = EngineJsonValue,
> = {
	readonly name: string;
	readonly version: number;
	readonly workflow: WorkflowDefinition<I, R, ActivityMap>;
	readonly activities: ActivityMap;
};

type PhaseStepInput<I extends EngineJsonValue, C extends CheckpointPhase> = {
	readonly stepIndex: number;
	readonly input: I;
	readonly checkpoint: C;
	readonly wake?: CheckpointTaskWake;
};

type AbortStepInput<I extends EngineJsonValue, C extends CheckpointPhase> = {
	readonly input: I;
	readonly checkpoint: C;
};

class CheckpointTaskFailedError extends Error {
	readonly code?: string;
	constructor(message: string, code?: string) {
		super(message);
		this.name = "CheckpointTaskFailedError";
		if (code !== undefined) this.code = code;
	}
}

/**
 * Compile a phase-checkpoint state machine into a standard tome workflow and its host activities.
 *
 * Unlike raw replay workflows, phase handlers run inside durable activities so authors can perform
 * arbitrary I/O, network requests, or non-deterministic work inside each phase and return the next
 * checkpointed state without writing deterministic workflow replay logic.
 */
export function defineCheckpointTask<I extends EngineJsonValue, C extends CheckpointPhase, R extends EngineJsonValue>(
	definition: CheckpointTaskDefinition<I, C, R>,
): CompiledCheckpointTask<I, R> {
	const name = definition.name.trim();
	if (!name) throw new RangeError("Checkpoint task name must be non-empty");
	const version = definition.version ?? 1;
	const strict = definition.onNoProgress === "fail";
	function bind(action: string, options?: StepOptions) {
		const previousActivity = `${name}.__${action}`;
		return version === 1
			? { name: previousActivity, options }
			: {
					name: `${previousActivity}@${version}`,
					options: { ...options, previousActivity },
				};
	}
	const initial = bind("initial", definition.stepOptions);
	const phase = bind("phase", definition.stepOptions ?? { retry: { maxAttempts: 1 } });
	const abort = bind("abort", { retry: { maxAttempts: 1 } });

	const activities: ActivityMap = {
		[initial.name]: async (input: I) => definition.initial(input),
		[phase.name]: async (raw: PhaseStepInput<I, C>, activity: ActivityContext) => {
			const phaseName: C["phase"] = raw.checkpoint.phase;
			if (!Object.hasOwn(definition.phases, phaseName)) {
				throw new Error(`Checkpoint task "${name}" has no handler for phase "${String(phaseName)}"`);
			}
			const handler = definition.phases[phaseName] as (
				ctx: CheckpointPhaseContext<I, C>,
			) => Promise<CheckpointTransition<C, R>>;
			if (typeof handler !== "function") throw new TypeError(`Invalid checkpoint handler for "${phaseName}"`);
			const transition = await handler({
				runId: activity.runId,
				stepIndex: raw.stepIndex,
				input: raw.input,
				checkpoint: strict ? cloneJson(raw.checkpoint) : raw.checkpoint,
				...(raw.wake === undefined ? {} : { wake: raw.wake }),
				signal: activity.signal,
				activity,
			});
			if (
				strict &&
				transition.status === "running" &&
				transition.progress === undefined &&
				jsonEqual(raw.checkpoint, transition.checkpoint)
			) {
				return {
					status: "failed",
					code: "CHECKPOINT_STALLED",
					error: `Checkpoint unchanged at step ${raw.stepIndex}. Advance the state, wait or declare progress.`,
				} satisfies CheckpointTransition<C, R>;
			}
			return transition;
		},
	};

	if (definition.abort) {
		const abortHandler = definition.abort;
		activities[abort.name] = async (raw: AbortStepInput<I, C>, activity: ActivityContext) => {
			await abortHandler({
				runId: activity.runId,
				input: raw.input,
				checkpoint: raw.checkpoint,
				signal: activity.signal,
				activity,
			});
			return null;
		};
	}

	const workflow: WorkflowDefinition<I, R, ActivityMap> = {
		name,
		version,
		...(definition.supervision === undefined ? {} : { supervision: definition.supervision }),
		...(definition.signals === undefined ? {} : { signals: definition.signals }),
		async run(wf: WorkflowContext<ActivityMap>, input: I): Promise<R> {
			const initialVersion = await wf.version?.("checkpoint-task.initial", 1, 2);
			let checkpoint =
				initialVersion === 1
					? definition.initial(input)
					: ((await wf.step("initial", initial.name, input, initial.options)) as C);
			let wake: CheckpointTaskWake | undefined;
			let stepIndex = 0;

			try {
				for (;;) {
					const stepKey = `phase:${stepIndex}:${checkpoint.phase}`;
					const transition = (await wf.step(
						stepKey,
						phase.name,
						{
							stepIndex,
							input,
							checkpoint,
							...(wake === undefined ? {} : { wake }),
						},
						phase.options,
					)) as CheckpointTransition<C, R>;
					wake = undefined;

					if (transition.status === "completed") {
						return transition.result;
					}
					if (transition.status === "failed") {
						throw new CheckpointTaskFailedError(transition.error, transition.code);
					}
					checkpoint = transition.checkpoint;

					if (transition.status === "sleeping") {
						if (transition.signals?.length) {
							wake = await wf.waitForSignal(
								`sleep:${stepIndex}`,
								transition.signals,
								transition.until === undefined ? undefined : { deadlineMs: transition.until },
							);
						} else if (transition.until !== undefined) {
							await wf.sleepUntil(`sleep:${stepIndex}`, transition.until);
							wake = { kind: "timeout" };
						} else {
							throw new Error(`Checkpoint task "${name}" sleeping transition requires until or signals`);
						}
					} else if (transition.status === "waiting") {
						if (transition.runIds.length === 0) {
							wake = { kind: "children", outcomes: [] };
						} else if (transition.policy === "any") {
							const candidates = Object.freeze([...transition.runIds]);
							const key = `wait:${stepIndex}`;
							const winner = wf.waitForAnyChild
								? await wf.waitForAnyChild(key, candidates)
								: await Promise.race(
										candidates.map(async (runId, idx) => ({
											runId,
											outcome: await wf.waitForChild(`${key}:${idx}`, runId),
										})),
									);
							if (!candidates.includes(winner.runId)) throw new TypeError("Invalid child selection");
							wake = { kind: "children", outcomes: [winner] };
						} else {
							const outcomes = await Promise.all(
								transition.runIds.map(async (runId, idx) => ({
									runId,
									outcome: await wf.waitForChild(`wait:${stepIndex}:${idx}`, runId),
								})),
							);
							wake = { kind: "children", outcomes };
						}
					}
					stepIndex++;
				}
			} catch (error) {
				if (wf.signal.aborted && definition.abort) {
					const runAbort = async (scope: WorkflowContext<ActivityMap>) => {
						await scope.step("abort", abort.name, { input, checkpoint }, abort.options);
					};
					if (wf.withCleanup) await wf.withCleanup(runAbort);
					else await wf.nonCancellable(() => runAbort(wf));
				}
				throw error;
			}
		},
	};

	return { name, version, workflow, activities };
}
