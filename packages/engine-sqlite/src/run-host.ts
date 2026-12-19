import type { CancellationEffects } from "./run-settlement.ts";
import type { ActivityMap, DurableEngine, EngineJsonValue, RunOutcome, WorkflowDefinition } from "@tome/core/engine";
import { copyJson } from "@tome/core/json";
import type { SqliteDatabase, SqliteExecutor } from "@tome/core/sqlite";
import type { SuspendReason } from "./suspension-reason.ts";
import type { AsyncScope } from "@tome/core/host";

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

export function cloneJsonValue<T>(value: T): T {
	return copyJson(value, { omitUndefinedProperties: true }) as T;
}

export function extractErrorMeta(error: unknown): {
	readonly message: string;
	readonly name?: string;
	readonly code?: string;
} {
	const message = error instanceof Error ? error.message : String(error);
	const name = error instanceof Error && error.name && error.name !== "Error" ? error.name : undefined;
	const code =
		error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
			? error.code
			: undefined;
	return {
		message,
		...(name === undefined ? {} : { name }),
		...(code === undefined ? {} : { code }),
	};
}
