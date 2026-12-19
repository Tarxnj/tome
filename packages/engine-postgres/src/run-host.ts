import type {
	ActivityMap,
	DurableEngine,
	EngineJsonValue,
	RunOutcome,
	StartRunOptions,
	WorkflowDefinition,
} from "@tome/core/engine";
import { copyJson } from "@tome/core/json";
import type { PostgresDatabase, PostgresExecutor } from "./database.ts";
import type { AsyncScope } from "@tome/core/host";

export type ExecutionHost = {
	readonly active: Map<string, ActiveExecution>;
	readonly activities: ActivityMap;
	admitRunTx<I extends EngineJsonValue>(
		tx: PostgresExecutor,
		options: StartRunOptions<I> & {
			readonly parentRunId?: string;
			readonly parentClosePolicy?: "cancel" | "abandon";
			readonly inheritedSupervision?: "drain";
			readonly cancelReason?: string;
		},
	): Promise<boolean>;
	assertLeaseTx(tx: PostgresExecutor, runId: string, epoch: number): Promise<void>;
	assertNoWaitCycleTx(tx: PostgresExecutor, waiterRunId: string, targetRunIds: readonly string[]): Promise<void>;
	cascadeCancelTx(
		tx: PostgresExecutor,
		rootRunId: string,
		reason: string,
		now: number,
	): Promise<{
		settledImmediately: { readonly runId: string; readonly reason: string }[];
		needsExecution: { readonly runId: string }[];
	}>;
	readonly cleanupScope: AsyncScope<boolean>;
	commitTerminalTx(tx: PostgresExecutor, runId: string, outcome: RunOutcome, now: number): Promise<void>;
	readonly db: PostgresDatabase;
	readonly defaultStepTimeoutMs: number;
	readonly maxReclaims: number;
	readonly missingCodePolicy: "fail" | "wait";
	reportError(error: unknown): void;
	notifyChannelPeers(payload?: string): Promise<void>;
	notifySettled(runId: string, outcome: RunOutcome): void;
	readonly now: () => number;
	readonly prefix: string;
	poke(): void;
	resolveWorkflow(name: string, version?: number): WorkflowDefinition | undefined;
	readonly uuid: () => string;
	readonly workerId: string;
	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found">;
	waitForRun: DurableEngine["waitForRun"];
};

export type ActiveExecution = {
	readonly runId: string;
	readonly leaseEpoch: number;
	readonly controller: AbortController;
	readonly infraController: AbortController;
	readonly done: Promise<void>;
	shutdownAborted: boolean;
	leaseLost: boolean;
};

export function cloneJson<T>(value: T): T {
	return copyJson(value, { omitUndefinedProperties: true }) as T;
}

export function extractErrorMeta(error: unknown): { readonly message: string; readonly code?: string } {
	const message = error instanceof Error ? error.message : String(error);
	const code =
		error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
			? error.code
			: undefined;
	return { message, ...(code === undefined ? {} : { code }) };
}
