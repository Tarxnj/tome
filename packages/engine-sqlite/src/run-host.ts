import type { ObservedSqliteDatabase, SqliteDatabase, SqliteExecutor } from "@tome/spine/sqlite";
import type { SqliteScheduleStore } from "./schedule-store.ts";
import type { workerPartition } from "./run-eligibility.ts";
import type { BorrowedSlot } from "./worker-capacity.ts";
import type { SqliteRunSettlement, CancellationEffects } from "./run-settlement.ts";
import type { Claims } from "./run-claims.ts";
import type { ActivityMap, DurableEngine, EngineJsonValue, RunOutcome, WorkflowDefinition } from "@tome/core/engine";

import type { SuspendReason } from "./suspension-reason.ts";
import type { AsyncScope } from "@tome/spine/platform";

export type ExecutionHost = {
	readonly activities: ActivityMap;
	readonly activityChildWaits: Map<string, Set<string>>;
	beforeStartTx(
		sql: SqliteExecutor,
		runId: string,
		workflow: string,
		parentRunId?: string,
		restart?: true,
	): Promise<void>;
	cancelRunInternal(
		runId: string,
		reason?: string,
		expectedLease?: { readonly runId: string; readonly owner: string; readonly epoch: number },
	): Promise<"cancelled" | "settled" | "not_found">;
	isClosing(): boolean;
	readonly db: SqliteDatabase;
	readonly defaultStepTimeoutMs: number;
	readonly heartbeatThrottleMs: number;
	readonly maxReclaims: number;
	readonly missingCodePolicy: "fail" | "wait";
	readonly now: () => number;
	readonly prefix: string;
	poke(): void;
	releaseLease(runId: string, leaseEpoch: number, duringShutdown: boolean): Promise<void>;
	renewLease(runId: string, exec: ActiveExecution, heartbeat?: EngineJsonValue): Promise<void>;
	reportError(error: unknown): void;
	requestCancelRun(
		runId: string,
		reason?: string,
		expectedLease?: { readonly runId: string; readonly owner: string; readonly epoch: number },
	): Promise<CancelRequestResult>;
	resolveWorkflow(name: string, version?: number): WorkflowDefinition | undefined;
	settleRun(runId: string, leaseEpoch: number, outcome: RunOutcome): Promise<void>;
	readonly signalScope: AsyncScope<ScopedSignal>;
	suspendRun(runId: string, leaseEpoch: number, reasons: readonly SuspendReason[]): Promise<void>;
	readonly transactionOwner: object;
	readonly uuid: () => string;
	readonly workerId: string;
	readonly workflows: Map<string, Map<number, WorkflowDefinition>>;
	waitForRun: DurableEngine["waitForRun"];
};

export type ActiveExecution = {
	readonly runId: string;
	readonly leaseEpoch: number;
	readonly controller: AbortController;
	readonly infraController: AbortController;
	done: Promise<void>;
	shutdownAborted: boolean;
	leaseLost: boolean;
};

export type ScopedSignal = {
	readonly exec: ActiveExecution;
	readonly signal: AbortSignal;
};

export type CancelRequestResult = CancellationEffects & {
	readonly status: "cancelled" | "settled" | "not_found";
};

export type LocalWaiter = {
	readonly resolve: (outcome: RunOutcome) => void;
	readonly reject: (error: unknown) => void;
};

export type SqliteEngineHost = ExecutionHost & {
	readonly db: ObservedSqliteDatabase;
	readonly settlement: SqliteRunSettlement;
	readonly schedules: SqliteScheduleStore;
	readonly worker: boolean;
	readonly partition: ReturnType<typeof workerPartition>;
	readonly active: Map<string, ActiveExecution>;
	readonly claims: Claims;
	readonly borrowedSlots: Map<string, BorrowedSlot>;
	readonly waiters: Map<string, Set<LocalWaiter>>;
	readonly leaseMs: number;
	ensureWritable(): void;
	ensureSweepTimer(): void;
	notifySettled(runId: string, outcome: RunOutcome): void;
};
