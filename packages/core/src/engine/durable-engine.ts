import type {
	CreateScheduleOptions,
	ListSchedulesOptions,
	ScheduleRecord,
	ScheduleTriggerResult,
	UpdateScheduleOptions,
} from "./schedules.ts";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { SnapshotSource } from "@tome/kit/state";
import type { SignalValidator } from "./signal-validation.ts";
import type { TaskTree, TaskGraph } from "./task-tree.ts";
import type { ApplicationTransactionScope, PostgresExecutor } from "./transactions.ts";

/** Scalar values that survive serialization in the workflow journal. */
export type EngineJsonPrimitive = null | boolean | number | string;
/** Data that can be recorded in a workflow journal and reconstructed on replay. */
export type EngineJsonValue =
	EngineJsonPrimitive | readonly EngineJsonValue[] | { readonly [key: string]: EngineJsonValue };

export const DEFAULT_STEP_TIMEOUT_MS = 5 * 60_000;

export class WaitCycleError extends Error {
	readonly code = "WAIT_CYCLE";
	readonly waiterRunId: string;
	readonly targetRunId: string;
	constructor(waiterRunId: string, targetRunId: string) {
		super(
			waiterRunId === targetRunId
				? `Wait cycle detected: run "${waiterRunId}" cannot wait on itself`
				: `Wait cycle detected: run "${waiterRunId}" waiting on "${targetRunId}" forms a cycle`,
		);
		this.name = "WaitCycleError";
		this.waiterRunId = waiterRunId;
		this.targetRunId = targetRunId;
	}
}

/** Bound the number of attempts and delays between retries of a step. */
export type StepRetryPolicy = {
	readonly maxAttempts?: number;
	readonly initialDelayMs?: number;
	readonly maxDelayMs?: number;
	readonly backoffCoefficient?: number;
};

/** Replay, retry and timeout options for one activity invocation. */
export type StepOptions = {
	/** Also accept results saved under this exact former activity name at this step key. */
	readonly previousActivity?: string;
	readonly retry?: StepRetryPolicy;
	readonly timeoutMs?: number;
	readonly heartbeatTimeoutMs?: number;
};

/** Database or memory scope for writes that must commit with a step. */
export type StepCommitTransaction =
	| { readonly kind: "postgres"; readonly scope: ApplicationTransactionScope }
	| {
			readonly kind: "sqlite";
			readonly sql: SqliteExecutor;
			readonly owner: object;
			readonly scope: ApplicationTransactionScope;
	  }
	| {
			readonly kind: "memory";
			readonly scope: ApplicationTransactionScope;
	  };

/** Recorded result or error for one workflow step before a migration. */
export type WorkflowJournalSnapshotEntry = {
	readonly stepKey: string;
	readonly kind: string;
	readonly activity?: string;
	readonly status: "ok" | "err";
	readonly value: EngineJsonValue;
};

/** A buffered signal available to a migration. */
export type WorkflowSignalSnapshotEntry = {
	readonly signal: string;
	readonly key: string;
	readonly payload: EngineJsonValue;
	readonly createdAt?: number;
};

/** The versions, input and recorded work available to a workflow migration. */
export type WorkflowMigrationContext = {
	readonly runId: string;
	readonly workflow: string;
	readonly fromVersion: number;
	readonly toVersion: number;
	readonly input: EngineJsonValue;
	readonly journal: readonly WorkflowJournalSnapshotEntry[];
	/** Buffered unconsumed signals waiting on this run at migration time. */
	readonly signals?: readonly WorkflowSignalSnapshotEntry[];
};

/** Replacement data to persist when moving a run to another workflow version. */
export type WorkflowMigrationResult = {
	readonly input?: EngineJsonValue;
	readonly journal?: readonly WorkflowJournalSnapshotEntry[];
	/** Optional replacement list of buffered unconsumed signals with migrated payloads. */
	readonly signals?: readonly WorkflowSignalSnapshotEntry[];
};

/** Host services for a single activity attempt, including cancellation and progress. */
export interface ActivityContext {
	readonly runId: string;
	readonly stepKey: string;
	readonly attempt: number;
	readonly signal: AbortSignal;
	/** Whole-run lease interruptions and the operator ceiling; graceful close and suspension do not increment it. */
	readonly recovery?: { readonly reclaims: number; readonly maxReclaims: number };
	readonly trace?: Readonly<Record<string, string>>;
	heartbeat?(details?: EngineJsonValue): void;
	/** Await this call to save application writes and this step's result in one transaction. A pending callback can be cancelled on return. */
	commit?<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T>;
	/** Restore saved handoffs before returning a cached result. Only prior children of this step qualify. */
	restoreChildHandoffs?(runIds: readonly string[]): void;
	/** Await result() in the activity or hand the wait to the workflow with handoff(). The engine cancels unclaimed work. */
	startChild?<I extends EngineJsonValue, R extends EngineJsonValue>(
		key: string,
		options: ChildRunOptions<I>,
	): Promise<ChildRunHandle<R>>;
}

/** Perform one host operation with its typed input and attempt context. */
export type ActivityHandler<I = EngineJsonValue, O = EngineJsonValue> = (input: I, ctx: ActivityContext) => Promise<O>;

/** Different keys accept different inputs. Only a known key can supply a concrete input type. */
export type ActivityMap = Record<string, ActivityHandler<never, unknown>>;
/** Infer the argument accepted by a named handler in the activity map. */
export type ActivityInput<A extends ActivityMap, K extends keyof A> = [Parameters<A[K]>[0]] extends [never]
	? EngineJsonValue
	: Parameters<A[K]>[0];
type StepResult<T> = unknown extends T ? EngineJsonValue : T extends void ? null : T;
/** Infer the journaled value of an awaited activity. A void return becomes null. */
export type ActivityOutput<A extends ActivityMap, K extends keyof A> = StepResult<Awaited<ReturnType<A[K]>>>;

/** Look up the handler for a persisted step. The engine validates its result at the journal boundary. */
export function resolveActivity(
	activities: ActivityMap,
	name: string,
): ActivityHandler<EngineJsonValue, unknown> | undefined {
	if (!Object.hasOwn(activities, name)) return;
	const handler = activities[name];
	if (typeof handler !== "function") return;
	return async (input, ctx): Promise<unknown> => Reflect.apply(handler, undefined, [input, ctx]);
}

declare const signalPayload: unique symbol;

/** Identifies a named signal and its key. A subscription from defineSignal preserves the payload for waitForSignal. */
export type SignalSubscription<T extends EngineJsonValue = EngineJsonValue> = {
	readonly [signalPayload]?: T;
	readonly signal: string;
	readonly key: string;
};

/** Either the delivered signal with its value or expiry of the wait. */
export type SignalWake<T extends EngineJsonValue = EngineJsonValue> =
	| { readonly kind: "signal"; readonly signal: string; readonly key: string; readonly value: T }
	| { readonly kind: "timeout" };

declare const runResult: unique symbol;

/** A run identifier from a typed handle remembers the result shape. A stored string still works for dynamic lookups. */
export type RunId<Result extends EngineJsonValue = EngineJsonValue> = string & { readonly [runResult]?: Result };

/** Final value, failure, or cancellation returned to a workflow waiter. */
export type RunOutcome<R extends EngineJsonValue = EngineJsonValue> =
	| { readonly status: "completed"; readonly value: R }
	| {
			readonly status: "failed";
			readonly error: { readonly name?: string; readonly message: string; readonly code?: string };
	  }
	| { readonly status: "cancelled"; readonly reason?: string };

/** Live runs can have a candidate while children drain. Only a settled run has a final outcome. */
export type RunState =
	| { readonly status: "queued" | "running" | "suspended" | "completing"; readonly outcome?: never }
	| { readonly status: "completed"; readonly outcome: Extract<RunOutcome, { status: "completed" }> }
	| { readonly status: "failed"; readonly outcome: Extract<RunOutcome, { status: "failed" }> }
	| { readonly status: "cancelled"; readonly outcome: Extract<RunOutcome, { status: "cancelled" }> };

/** Identity, ownership and current state of one run, as reported by the engine. */
export type RunRecord = RunState & {
	readonly runId: string;
	readonly workflow: string;
	readonly parentRunId?: string;
	readonly parentClosePolicy?: "cancel" | "abandon";
	readonly supervision?: "drain";
	readonly candidateOutcome?: RunOutcome;
	/** Roots admitted through a replaceable run session carry its logical name. */
	readonly sessionName?: string;
};

/** Identifies a run whose resources are about to be created or reopened. */
export type RunStartTransition = {
	readonly runId: string;
	readonly workflow: string;
	readonly parentRunId?: string;
	/** An explicit operator requeue starts a new resource incarnation without reviving retired references. */
	readonly restart?: true;
};

/** Identifies a run and the final outcome about to be committed. */
export type RunTerminalTransition = RunStartTransition & {
	readonly outcome: RunOutcome;
};

/** Transaction or staged memory writes that participate in a run transition. */
export type RunTerminalScope =
	| { readonly kind: "postgres"; readonly owner: object; readonly sql: PostgresExecutor }
	| { readonly kind: "sqlite"; readonly sql: SqliteExecutor; readonly owner: object }
	| {
			readonly kind: "memory";
			readonly applicationScope?: ApplicationTransactionScope;
			stage(apply: () => void): void;
	  };

/** Prepare resource changes that must commit with run creation or settlement. */
export interface RunTerminalParticipant {
	/** Idempotent reconciliation of live run scope; may also be called when an older run is reopened. */
	beforeStart?(transition: RunStartTransition, scope: RunTerminalScope): void | Promise<void>;
	/** Prepare only. SQL writes join the terminal transaction; memory changes use infallible staged callbacks. */
	beforeTerminal(transition: RunTerminalTransition, scope: RunTerminalScope): void | Promise<void>;
}

/** The child that settled and the result it produced. */
export type ChildRunSelection<R extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly outcome: RunOutcome<R>;
};

/** The child workflow, its input and the policy to apply when its parent closes. */
export type ChildRunOptions<I extends EngineJsonValue = EngineJsonValue> = StartRunOptions<I> & {
	readonly parentClosePolicy?: "cancel" | "abandon";
};

/** A child identifier with operations for waiting and cancellation. */
export interface ChildRunHandle<R extends EngineJsonValue = EngineJsonValue> {
	readonly runId: RunId<R>;
	result(): Promise<RunOutcome<R>>;
	/** Activity children only. Release the local result waiter while the owning workflow waits by run ID. */
	handoff?(): void;
	cancel(reason?: string): Promise<void>;
}

/** Record steps, wait for signals and coordinate children from replayable code. */
export interface WorkflowContext<A extends ActivityMap = ActivityMap> {
	readonly runId: string;
	readonly signal: AbortSignal;
	now(stepKey: string): Promise<number>;
	uuid(stepKey: string): Promise<string>;
	step<K extends keyof A & string>(
		stepKey: string,
		activity: K,
		input: ActivityInput<A, K>,
		options?: StepOptions,
	): Promise<ActivityOutput<A, K>>;
	sleepUntil(stepKey: string, timestampMs: number): Promise<void>;
	waitForSignal<T extends EngineJsonValue = EngineJsonValue>(
		stepKey: string,
		subscriptions: readonly SignalSubscription<T>[],
		options?: { readonly deadlineMs?: number },
	): Promise<SignalWake<T>>;
	/** Portable branch-local cleanup. Use the supplied scope for protected operations. */
	withCleanup?<T>(fn: (scope: WorkflowContext<A>) => Promise<T>): Promise<T>;
	/** Legacy callback capture requires a host with native asynchronous context. */
	nonCancellable<T>(fn: () => Promise<T>): Promise<T>;
	startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
		stepKey: string,
		options: ChildRunOptions<I>,
	): Promise<ChildRunHandle<R>>;
	waitForChild<R extends EngineJsonValue = EngineJsonValue>(stepKey: string, runId: RunId<R>): Promise<RunOutcome<R>>;
	waitForAnyChild?<R extends EngineJsonValue = EngineJsonValue>(
		stepKey: string,
		runIds: readonly RunId<R>[],
	): Promise<ChildRunSelection<R>>;
	/** Deterministic in-workflow version gate for safely patching in-flight runs. */
	version?(changeId: string, minSupported: number, maxSupported: number): Promise<number>;
}

/** A named, versioned workflow with typed input, output and available activities. */
export type WorkflowDefinition<
	I extends EngineJsonValue = EngineJsonValue,
	R extends EngineJsonValue = EngineJsonValue,
	A extends ActivityMap = ActivityMap,
> = {
	readonly name: string;
	readonly version?: number;
	/** Stable build identifier for patch gates, including changes to helpers or captured configuration. */
	readonly revision?: string;
	/** Native engines drain owned children by default. Manual workflows join explicitly and cancel remaining owned children on return. */
	readonly supervision?: "drain" | "manual";
	/** Optional signal validators enforced before storing incoming signals for this workflow. */
	readonly signals?: readonly SignalValidator[];
	/** Optional state migration from an older persisted workflow version to this version. */
	readonly migrate?: (context: WorkflowMigrationContext) => WorkflowMigrationResult;
	run(wf: WorkflowContext<A>, input: I): Promise<R>;
};

/** Resolve supervision at admission so reopening a run retains the policy under which it started. */
export function drainsOwnedChildren(mode: WorkflowDefinition["supervision"], parentDrains = true): boolean {
	return mode === undefined ? parentDrains : mode === "drain";
}

/** Identify the workflow and input to start, with optional version and concurrency constraints. */
export type StartRunOptions<I extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly workflow: string;
	readonly version?: number;
	readonly concurrencyKey?: string;
	readonly input: I;
	readonly trace?: Readonly<Record<string, string>>;
};

/** Address a running workflow by ID and deliver a payload under a signal name and key. */
export type SendSignalOptions<T extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly signal: string;
	readonly key: string;
	readonly payload: T;
	readonly validator?: SignalValidator<T>;
	/** Save the validated value before delivery. A duplicate stops dispatch. */
	readonly buffer?: (payload: EngineJsonValue) => Promise<"delivered" | "duplicate">;
};

/** Only runs admitted through this handle end when the caller replaces or closes its session. */
export interface RunSession {
	readonly startRun: DurableEngine["startRun"];
	/** Request cancellation of current roots and their owned work. A stale handle does nothing. */
	close(): Promise<void>;
}

/** Execution contract implemented by built-in engines and any adapters supplied by an application. */
export interface DurableEngine {
	/** An observer refuses mutations and never claims or recovers work. Pair it with a read-only store. */
	readonly readOnly?: boolean;
	readonly buffersSignals?: boolean;
	readonly validatesSignals?: boolean;
	/** The adapter awaits SendSignalOptions.buffer after validation and before dispatch. */
	readonly supportsSignalBufferCallback?: true;
	readonly supervisedChildren?: true;
	/** Repeated starts with one run ID are idempotent across processes and restarts. */
	readonly durableStartIds?: true;
	/** Engine supports native durable recurring/cron schedules. */
	readonly supportsSchedules?: true;
	register(definitions: { readonly workflows: readonly WorkflowDefinition[]; readonly activities: ActivityMap }): void;
	startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }>;
	/** Call before starting workers to cancel the previous caller's transient work under this name. */
	openRunSession?(name: string): Promise<RunSession>;
	/** Start a conversation turn under its live owner, or independently after the owner has settled. */
	startRunForOwner?<I extends EngineJsonValue>(
		ownerRunId: string,
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }>;
	/** Return true when turn admission shares this store transaction, false for a separate backend. */
	startRunForOwnerInTransaction?<I extends EngineJsonValue>(
		scope: ApplicationTransactionScope,
		ownerRunId: string,
		options: StartRunOptions<I>,
	): Promise<boolean>;
	/** Whether a run may own a new conversation. An incompatible transaction returns undefined. */
	canOwnConversation?(runId: string, scope?: ApplicationTransactionScope): Promise<boolean | undefined>;
	sendSignal<T extends EngineJsonValue>(
		options: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined>;
	waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>>;
	getRunRecord?(runId: string): Promise<RunRecord | undefined>;
	listRunRecords?(): Promise<readonly RunRecord[]>;
	/** Committed full-value ownership views. Persistent engines expose restart-stable cursors. */
	taskTreeSource?(rootRunId: string): SnapshotSource<TaskTree>;
	/** Optional observation of active work across the engine, including detached roots. */
	taskGraphSource?(): SnapshotSource<TaskGraph>;
	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found">;
	createSchedule?<I extends EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord>;
	getSchedule?(scheduleId: string): Promise<ScheduleRecord | undefined>;
	listSchedules?(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]>;
	updateSchedule?<I extends EngineJsonValue>(
		scheduleId: string,
		patch: UpdateScheduleOptions<I>,
	): Promise<ScheduleRecord | undefined>;
	pauseSchedule?(scheduleId: string): Promise<boolean>;
	resumeSchedule?(scheduleId: string): Promise<boolean>;
	deleteSchedule?(scheduleId: string): Promise<boolean>;
	triggerSchedule?(scheduleId: string): Promise<ScheduleTriggerResult>;
	close(): Promise<void>;
}
