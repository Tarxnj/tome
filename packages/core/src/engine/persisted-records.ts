import { isRecord, parseJson } from "./parse-json.ts";
import { decodeRunSummary, type RunSummaryRow, type PersistedRunRecord } from "./run-record.ts";
import type { EngineJsonValue, SignalSubscription } from "./durable-engine.ts";

type SqlNumber = number | string | bigint;
/** Driver-specific number columns in a stored workflow run. */
export type PersistedRunRow<N extends SqlNumber> = RunSummaryRow & {
	definition_revision: string | null;
	waiting_activities_json: string | null;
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

const journalKinds = [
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

function integer(raw: SqlNumber): number {
	if (typeof raw === "string" ? !/^-?[0-9]+$/.test(raw) : typeof raw !== "number" && typeof raw !== "bigint")
		throw new TypeError("Expected a stored decimal integer");
	const value = Number(raw);
	if (!Number.isSafeInteger(value)) throw new TypeError(`Invalid stored integer ${raw}`);
	return value;
}

function nullableInteger(raw: SqlNumber | null) {
	return raw === null ? null : integer(raw);
}

/** Decode the subscriptions used to wake a suspended run. */
export function decodeSignalSubscriptions(json: string): SignalSubscription[] {
	const value: unknown = JSON.parse(json);
	if (!Array.isArray(value)) throw new TypeError("Invalid signal subscriptions");
	return value.map((item) => {
		if (!isRecord(item) || typeof item.signal !== "string" || typeof item.key !== "string")
			throw new TypeError("Invalid signal subscription");
		return { signal: item.signal, key: item.key };
	});
}

/** Decode a full SQL run, including driver-specific integer representations. */
export function decodePersistedRun(row: PersistedRunRow<SqlNumber>): PersistedRunRecord {
	const cancelled = integer(row.cancel_requested);
	if (cancelled !== 0 && cancelled !== 1) throw new TypeError("Invalid stored cancellation flag");
	const leaseExpiresAt = nullableInteger(row.lease_expires_at);
	const wakeAt = nullableInteger(row.wake_at);
	const settledAt = nullableInteger(row.settled_at);
	return {
		...decodeRunSummary(row),
		version: integer(row.version),
		...(row.concurrency_key === null ? {} : { concurrencyKey: row.concurrency_key }),
		input: parseJson(row.input_json),
		...(row.lease_owner === null ? {} : { leaseOwner: row.lease_owner }),
		...(leaseExpiresAt === null ? {} : { leaseExpiresAt }),
		reclaimCount: integer(row.reclaim_count),
		...(row.heartbeat_json === null ? {} : { heartbeat: parseJson(row.heartbeat_json) }),
		...(wakeAt === null ? {} : { wakeAt }),
		...(row.waiting_signals_json === null
			? {}
			: { waitingSignals: decodeSignalSubscriptions(row.waiting_signals_json) }),
		cancelRequested: cancelled === 1,
		...(row.cancel_reason === null ? {} : { cancelReason: row.cancel_reason }),
		createdAt: integer(row.created_at),
		updatedAt: integer(row.updated_at),
		...(settledAt === null ? {} : { settledAt }),
	};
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
		createdAt: integer(row.created_at),
	};
}
