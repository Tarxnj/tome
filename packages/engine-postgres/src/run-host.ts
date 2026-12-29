import type {
	RunTerminalParticipant,
	ActivityMap,
	DurableEngine,
	EngineJsonValue,
	RunOutcome,
	StartRunOptions,
	WorkflowDefinition,
} from "@tome/core/engine";
import type { PostgresScheduleStore } from "./schedule-store.ts";

import type { PostgresDatabase, PostgresExecutor } from "./database.ts";
import type { AsyncScope } from "@tome/kit/platform";

export type ExecutionHost = {
	readonly participants: readonly RunTerminalParticipant[];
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
		effects: CancellationBatch,
		deferTerminal: boolean,
	): Promise<void>;
	readonly cleanupScope: AsyncScope<boolean>;
	commitTerminalTx(tx: PostgresExecutor, runId: string, outcome: RunOutcome, now: number): Promise<void>;
	readonly db: PostgresDatabase;
	readonly defaultStepTimeoutMs: number;
	readonly maxReclaims: number;
	readonly missingCodePolicy: "fail" | "wait";
	reportError(error: unknown): void;
	notifyChannelPeers(payload: string): Promise<void>;
	notifySettled(runId: string, outcome: RunOutcome): void;
	readonly now: () => number;
	readonly prefix: string;
	poke(): void;
	resolveWorkflow(name: string, version?: number): WorkflowDefinition | undefined;
	readonly uuid: () => string;
	readonly workerId: string;
	cancelRun(runId: string, reason?: string, parent?: ActiveExecution): Promise<"cancelled" | "settled" | "not_found">;
	waitForRun: DurableEngine["waitForRun"];
};

export type ActiveExecution = {
	readonly waiting: Set<{ readonly runId: string }>;
	readonly borrowedFrom: string | null;
	readonly runId: string;
	readonly leaseEpoch: number;
	readonly controller: AbortController;
	readonly infraController: AbortController;
	readonly done: Promise<void>;
	shutdownAborted: boolean;
	leaseLost: boolean;
};

export type PostgresEngineHost = ExecutionHost & {
	readonly schedules: PostgresScheduleStore;
	readonly workflows: Map<string, Map<number, WorkflowDefinition>>;
	readonly worker: boolean;
	isClosing(): boolean;
};

type Cancellation = { readonly runId: string; readonly reason: string };

export type CancellationBatch = {
	readonly settled: Cancellation[];
	readonly pending: (Cancellation & { readonly workflow: string; readonly version: number })[];
};

/** Publish only cancellations from the attempt that committed. */
export async function cancellationTransaction<T>(
	host: ExecutionHost,
	operation: (tx: PostgresExecutor, effects: CancellationBatch) => Promise<T>,
) {
	const { result, effects } = await host.db.transaction(async (tx) => {
		const effects: CancellationBatch = { settled: [], pending: [] };
		return { result: await operation(tx, effects), effects };
	});
	for (const { runId, reason } of effects.settled) host.notifySettled(runId, { status: "cancelled", reason });
	// A parent may be waiting on one of these children. Interrupt descendants first.
	for (const { runId, reason } of effects.pending.toReversed()) {
		host.active.get(runId)?.controller.abort(new Error(reason));
	}
	return { result, pending: effects.pending };
}
