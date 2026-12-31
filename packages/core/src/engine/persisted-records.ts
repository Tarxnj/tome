import { readSubscriptions } from "./signal-validation.ts";
import { parseJson } from "@tome/kit/json";
import { decodeRunSummary, type RunSummaryRow, type PersistedRunRecord } from "./run-record.ts";
import type { EngineJsonValue, RunOutcome, SignalSubscription, WorkflowDefinition } from "./durable-engine.ts";

export type SqlNumber = number | string | bigint;
/** Driver-specific number columns in a stored workflow run. */
export type PersistedRunRow<N extends SqlNumber> = RunSummaryRow & {
	definition_revision: string | null;
	waiting_activities_json: string | null;
	/** Only projection queries join the scheduler's lock state. */
	blocked_key?: string | null;
	version: N;
	concurrency_key: string | null;
	concurrency_acquired: N;
	input_json: string;
	trace_json: string | null;
	lease_owner: string | null;
	lease_expires_at: N | null;
	lease_epoch: N;
	reclaim_count: N;
	heartbeat_json: string | null;
	wake_at: N | null;
	waiting_signals_json: string | null;
	cancel_requested: N;
	created_at: N;
	updated_at: N;
	settled_at: N | null;
	signal_schemas_json: string | null;
};

export type PersistedJournalRow<N extends SqlNumber> = {
	run_id: string;
	step_key: string;
	kind: string;
	activity: string | null;
	status: string;
	value_json: string;
	created_at: N;
};

export const journalKinds = [
	"now",
	"uuid",
	"step",
	"sleep",
	"signal",
	"child",
	"activity_child",
	"wait_child",
	"wait_any_child",
	"version",
] as const;
export type EngineJournalKind = (typeof journalKinds)[number];
export type EngineJournalEntry = {
	readonly runId: string;
	readonly stepKey: string;
	readonly kind: EngineJournalKind;
	readonly activity?: string;
	readonly status: "ok" | "err";
	readonly value: EngineJsonValue;
	readonly createdAt: number;
};

export function storedInteger(raw: SqlNumber): number {
	if (typeof raw === "string" ? !/^-?[0-9]+$/.test(raw) : typeof raw !== "number" && typeof raw !== "bigint")
		throw new TypeError("Expected a stored decimal integer");
	const value = Number(raw);
	if (!Number.isSafeInteger(value)) throw new TypeError(`Invalid stored integer ${raw}`);
	return value;
}

function nullableInteger(raw: SqlNumber | null) {
	return raw === null ? null : storedInteger(raw);
}

/** Decode the subscriptions used to wake a suspended run. */
export function decodeSignalSubscriptions(json: string): SignalSubscription[] {
	return readSubscriptions(JSON.parse(json));
}

function activityNames(json: string): string[] {
	const names: unknown = JSON.parse(json);
	if (!Array.isArray(names) || !names.every((name): name is string => typeof name === "string" && name.length > 0))
		throw new TypeError("Invalid stored activity names");
	return names;
}

export type WaitRow = {
	wake_at: SqlNumber | null;
	waiting_signals_json: string | null;
	waiting_activities_json?: string | null;
	blocked_key?: string | null;
};

/** Decode waits identically in the active graph, an owned tree and a full run record. */
export function decodeWaits(row: WaitRow) {
	return {
		...(row.wake_at !== null && { wakeAt: storedInteger(row.wake_at) }),
		...(row.waiting_signals_json !== null && { waitingSignals: decodeSignalSubscriptions(row.waiting_signals_json) }),
		...(row.waiting_activities_json != null && { waitingActivities: activityNames(row.waiting_activities_json) }),
		...(row.blocked_key != null && { blockedKey: row.blocked_key }),
	};
}

/** Apply a previously committed cancellation before publishing a normal or recovered outcome. */
export function decodeCancellationRequest(
	row: Pick<PersistedRunRow<SqlNumber>, "cancel_requested" | "cancel_reason">,
): Extract<RunOutcome, { status: "cancelled" }> | undefined {
	const flag = storedInteger(row.cancel_requested);
	if (flag === 0) return;
	if (flag !== 1) throw new TypeError("Invalid stored cancellation flag");
	return { status: "cancelled", ...(row.cancel_reason === null ? {} : { reason: row.cancel_reason }) };
}

/** Decode a full SQL run, including driver-specific integer representations. */
export function decodePersistedRun(row: PersistedRunRow<SqlNumber>): PersistedRunRecord {
	const leaseExpiresAt = nullableInteger(row.lease_expires_at);
	const settledAt = nullableInteger(row.settled_at);
	return {
		...decodeRunSummary(row),
		version: storedInteger(row.version),
		...(row.concurrency_key === null ? {} : { concurrencyKey: row.concurrency_key }),
		input: parseJson(row.input_json),
		...(row.lease_owner === null ? {} : { leaseOwner: row.lease_owner }),
		...(leaseExpiresAt === null ? {} : { leaseExpiresAt }),
		reclaimCount: storedInteger(row.reclaim_count),
		...(row.heartbeat_json === null ? {} : { heartbeat: parseJson(row.heartbeat_json) }),
		...decodeWaits(row),
		cancelRequested: decodeCancellationRequest(row) !== undefined,
		...(row.cancel_reason === null ? {} : { cancelReason: row.cancel_reason }),
		createdAt: storedInteger(row.created_at),
		updatedAt: storedInteger(row.updated_at),
		...(settledAt === null ? {} : { settledAt }),
	};
}

/** A missing version describes this worker only. A peer can still claim the run. */
export type WorkerRunRecord = PersistedRunRecord & { readonly missingWorkflowVersion?: number };

export function decodeWorkerRun(
	row: PersistedRunRow<SqlNumber>,
	host: {
		readonly worker: boolean;
		readonly missingCodePolicy: "wait" | "fail";
		resolveWorkflow(name: string, version?: number): WorkflowDefinition | undefined;
	},
): WorkerRunRecord {
	const run = decodePersistedRun(row);
	if (!host.worker || run.status !== "queued" || host.resolveWorkflow(run.workflow, run.version)) return run;
	const latest = host.resolveWorkflow(run.workflow);
	if (latest && (latest.version ?? 1) > run.version && (latest.migrate || host.missingCodePolicy === "fail"))
		return run;
	return { ...run, missingWorkflowVersion: run.version };
}

/** Validate a journal event before presenting its kind, outcome and decoded value. */
export function decodeJournalEntry(row: PersistedJournalRow<SqlNumber>): EngineJournalEntry {
	const kind = journalKinds.find((candidate) => candidate === row.kind);
	if (!kind) throw new TypeError(`Unknown journal kind ${row.kind}`);
	if (row.status !== "ok" && row.status !== "err") throw new TypeError(`Unknown journal status ${row.status}`);
	return {
		runId: row.run_id,
		stepKey: row.step_key,
		kind,
		...(row.activity === null ? {} : { activity: row.activity }),
		status: row.status,
		value: parseJson(row.value_json),
		createdAt: storedInteger(row.created_at),
	};
}
