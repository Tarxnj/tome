import { parseJson, cloneJson } from "@tome/kit/json";
import type {
	ChildRunOptions,
	ChildRunSelection,
	SignalWake,
	EngineJsonValue,
	RunOutcome,
	RunRecord,
	RunState,
	SignalSubscription,
} from "./durable-engine.ts";

export function isEngineKey(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && !value.includes("\0") && value.isWellFormed();
}

/** Reject IDs that can alias another run when a database driver encodes them as text. */
export function assertRunId(runId: string): void {
	if (!isEngineKey(runId)) throw new TypeError("Run ID must be non-empty Unicode text without NUL");
}

function assertParentClosePolicy(policy: string): asserts policy is NonNullable<ChildRunOptions["parentClosePolicy"]> {
	if (policy !== "cancel" && policy !== "abandon") throw new TypeError(`Invalid parent close policy ${policy}`);
}

export function readRunOptions<I extends EngineJsonValue>(request: ChildRunOptions<I>) {
	const { runId, workflow, input, trace, version, concurrencyKey, parentClosePolicy } = request;
	return {
		runId,
		workflow,
		input,
		...(trace !== undefined && { trace }),
		...(version !== undefined && { version }),
		...(concurrencyKey !== undefined && { concurrencyKey }),
		...(parentClosePolicy !== undefined && { parentClosePolicy }),
	};
}

/** Capture a run's identity, data and constraints before an asynchronous admission or dispatch. */
export function snapshotRunOptions<I extends EngineJsonValue>(request: ChildRunOptions<I>): ChildRunOptions<I> {
	const options = readRunOptions(request);
	assertRunId(options.runId);
	if (options.version !== undefined && (!Number.isSafeInteger(options.version) || options.version < 1))
		throw new RangeError("Workflow version must be a positive safe integer");
	if (!isEngineKey(options.workflow)) throw new TypeError("Workflow name must be non-empty Unicode text without NUL");
	if (options.concurrencyKey !== undefined && !isEngineKey(options.concurrencyKey))
		throw new TypeError("Concurrency key must be non-empty Unicode text without NUL");
	if (options.parentClosePolicy !== undefined) assertParentClosePolicy(options.parentClosePolicy);
	options.input = cloneJson(options.input);
	if (options.trace !== undefined) options.trace = readTrace({ ...options.trace });
	return options;
}

/** Run metadata persisted by the SQL workflow engines. */
export type PersistedRunRecord = RunRecord & {
	readonly version: number;
	readonly concurrencyKey?: string;
	readonly input: EngineJsonValue;
	readonly leaseOwner?: string;
	readonly leaseExpiresAt?: number;
	readonly reclaimCount: number;
	readonly heartbeat?: EngineJsonValue;
	readonly wakeAt?: number;
	readonly waitingSignals?: readonly SignalSubscription[];
	readonly waitingActivities?: readonly string[];
	readonly blockedKey?: string;
	readonly cancelRequested: boolean;
	readonly cancelReason?: string;
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly settledAt?: number;
};

type RunFailure = Extract<RunOutcome, { status: "failed" }>["error"];

function isRunFailure(error: unknown): error is RunFailure {
	return (
		typeof error === "object" &&
		error !== null &&
		"message" in error &&
		typeof error.message === "string" &&
		(!("name" in error) || typeof error.name === "string") &&
		(!("code" in error) || typeof error.code === "string")
	);
}

function isRunOutcome(value: EngineJsonValue): value is RunOutcome {
	if (typeof value !== "object" || value === null || !("status" in value)) return false;
	switch (value.status) {
		case "completed":
			return !("error" in value) && !("reason" in value) && "value" in value && value.value !== undefined;
		case "failed":
			return !("value" in value) && !("reason" in value) && "error" in value && isRunFailure(value.error);
		case "cancelled":
			return (
				!("value" in value) && !("error" in value) && (!("reason" in value) || typeof value.reason === "string")
			);
		default:
			return false;
	}
}

/** Validate the terminal envelope. The workflow owns the application-specific type of the value. */
export function readChildOutcome<T extends EngineJsonValue = EngineJsonValue>(value: EngineJsonValue): RunOutcome<T> {
	if (!isRunOutcome(value)) throw new TypeError("Invalid child outcome");
	return value.status === "completed" ? { status: "completed", value: value.value as T } : value;
}

/** A saved winner must belong to the set the caller is waiting for. */
export function readChildSelection<T extends EngineJsonValue = EngineJsonValue>(
	value: EngineJsonValue,
	runIds: readonly string[],
): ChildRunSelection<T> {
	if (
		!value ||
		typeof value !== "object" ||
		!("runId" in value) ||
		typeof value.runId !== "string" ||
		!runIds.includes(value.runId) ||
		!("outcome" in value)
	)
		throw new TypeError("Invalid child selection");
	return { runId: value.runId, outcome: readChildOutcome<T>(value.outcome) };
}

/** Only a timeout or an event for the original signal name and key can complete the wait. */
export function readSignalWake<T extends EngineJsonValue = EngineJsonValue>(
	event: EngineJsonValue,
	subscriptions: readonly SignalSubscription[],
): SignalWake<T> {
	if (event && typeof event === "object" && "kind" in event) {
		if (event.kind === "timeout" && !("value" in event) && !("key" in event) && !("signal" in event))
			return { kind: "timeout" };
		if (event.kind === "signal" && "value" in event && "signal" in event && "key" in event) {
			const target = subscriptions.find((s) => s.signal === event.signal && s.key === event.key);
			if (target) return { kind: "signal", signal: target.signal, key: target.key, value: event.value as T };
		}
	}
	throw new TypeError("Invalid stored signal wake");
}

function isTrace(value: unknown): value is Record<string, string> {
	return (
		value !== null &&
		typeof value === "object" &&
		!Array.isArray(value) &&
		Object.values(value).every((v) => typeof v === "string")
	);
}

/** Read trace tags without coercing nested data or numeric identifiers into strings. */
export function readTrace(value: EngineJsonValue): Readonly<Record<string, string>> {
	if (!isTrace(value)) throw new TypeError("Invalid stored trace");
	return value;
}

/** Read a proposed result before exposing or committing it after supervised work finishes. */
export function decodeCandidateOutcome(json: string): RunOutcome {
	const candidate = parseJson(json);
	if (!isRunOutcome(candidate)) throw new TypeError("Invalid candidate outcome");
	return candidate;
}

/** Derive the terminal status from the result. Reject unknown or incomplete states at the storage boundary. */
export function runStateOf(state: string | RunOutcome): RunState {
	if (typeof state === "string") {
		switch (state) {
			case "queued":
			case "running":
			case "suspended":
			case "completing":
				return { status: state };
			default:
				throw new TypeError(`Missing outcome or invalid run status ${state}`);
		}
	}
	if (!isRunOutcome(state)) throw new TypeError("Invalid run outcome");
	switch (state.status) {
		case "completed":
			return { status: state.status, outcome: state };
		case "failed":
			return { status: state.status, outcome: state };
		case "cancelled":
			return { status: state.status, outcome: state };
	}
}

/** Columns needed to inspect run status and ownership without reading inputs or worker leases. */
export type RunSummaryRow = {
	run_id: string;
	workflow: string;
	status: string;
	parent_run_id: string | null;
	parent_close_policy: string | null;
	supervision: string | null;
	session_name?: string | null;
	completion_json: string | null;
	output_json: string | null;
	error_json: string | null;
	cancel_reason: string | null;
};

/** Decode a run list entry using the same rules as the detailed record. */
export function decodeRunSummary(row: RunSummaryRow): RunRecord {
	if (row.supervision !== null && row.supervision !== "drain" && row.supervision !== "manual")
		throw new TypeError(`Invalid stored supervision ${row.supervision}`);
	const policy = row.parent_close_policy;
	if (policy !== null) assertParentClosePolicy(policy);
	return {
		runId: row.run_id,
		workflow: row.workflow,
		...runStateOf(decodeRunOutcome(row) ?? row.status),
		...(row.supervision === "drain" ? { supervision: "drain" } : {}),
		...(row.session_name != null && { sessionName: row.session_name }),
		...(row.completion_json === null ? {} : { candidateOutcome: decodeCandidateOutcome(row.completion_json) }),
		...(row.parent_run_id === null ? {} : { parentRunId: row.parent_run_id }),
		...(policy === null ? {} : { parentClosePolicy: policy }),
	};
}

/** Decode the terminal fields common to SQL run records. */
export function decodeRunOutcome<R extends EngineJsonValue = EngineJsonValue>(row: {
	readonly status: string;
	readonly output_json: string | null;
	readonly error_json: string | null;
	readonly cancel_reason: string | null;
}): RunOutcome<R> | undefined {
	if (row.status === "completed") {
		return {
			status: "completed",
			value: (row.output_json === null ? null : parseJson(row.output_json)) as R,
		};
	}
	if (row.status === "failed") {
		const error: unknown = row.error_json === null ? { message: "Run failed" } : JSON.parse(row.error_json);
		if (!isRunFailure(error)) throw new TypeError("Invalid stored run error");
		return { status: "failed", error };
	}
	if (row.status === "cancelled") {
		return {
			status: "cancelled",
			...(row.cancel_reason === null ? {} : { reason: row.cancel_reason }),
		};
	}
	return undefined;
}

/** Match the code point order of persisted keys when sorting in memory. */
export function compareRecordKeys(a: string, b: string): number {
	let i = 0;
	let j = 0;
	for (;;) {
		const cpA = a.codePointAt(i);
		const cpB = b.codePointAt(j);
		if (cpA === undefined || cpB === undefined) return a.length - b.length;
		if (cpA !== cpB) return cpA - cpB;
		i += cpA > 0xffff ? 2 : 1;
		j += cpB > 0xffff ? 2 : 1;
	}
}
