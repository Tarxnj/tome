import {
	extractErrorMeta,
	prepareSignal,
	readSignalWake,
	decodeSignalSubscriptions,
	SignalValidationError,
	type SendSignalOptions,
	type EngineJsonValue,
	type WorkflowDefinition,
	type SignalSubscription,
	type SignalWake,
} from "@tome/core/engine";
import { parseJson, cloneJson } from "@tome/kit/json";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { isSettledStatus, type JournalRow } from "./engine-records.ts";

export async function deliverSignal<T extends EngineJsonValue>(
	tx: SqliteExecutor,
	prefix: string,
	options: SendSignalOptions<T>,
	now: number,
	workflows: ReadonlyMap<string, ReadonlyMap<number, WorkflowDefinition>>,
): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
	const row = await tx.get<{
		workflow: string;
		version: number;
		status: string;
		waiting_signals_json: string | null;
		signal_schemas_json: string | null;
	}>(
		`SELECT workflow, version, status, waiting_signals_json, signal_schemas_json FROM ${prefix}runs WHERE run_id = ?`,
		options.runId,
	);
	if (!row) return "not_found" as const;
	if (isSettledStatus(row.status) || row.status === "completing") return "closed" as const;
	const def = workflows.get(row.workflow)?.get(row.version);
	const { payload, validated } = prepareSignal(options, def?.signals, row.signal_schemas_json, cloneJson);
	const key = [options.runId, options.signal, options.key] as const;
	const expired = await tx.get(
		`SELECT 1 FROM ${prefix}signal_waits WHERE run_id = ? AND signal = ? AND key = ?
		 GROUP BY run_id HAVING COUNT(deadline_ms) = COUNT(*) AND MAX(deadline_ms) <= ?`,
		...key,
		now,
	);
	if (expired) {
		const accepted = await tx.get(
			`SELECT 1 FROM ${prefix}signals WHERE run_id = ? AND signal = ? AND key = ?`,
			...key,
		);
		return accepted ? ("duplicate" as const) : ("closed" as const);
	}
	const inserted = await tx.runCounted(
		`INSERT OR IGNORE INTO ${prefix}signals (run_id, signal, key, payload_json, validated, consumed, created_at)
		 VALUES (?, ?, ?, ?, ?, 0, ?)`,
		options.runId,
		options.signal,
		options.key,
		JSON.stringify(payload),
		validated,
		now,
	);
	if (inserted === 0) {
		const prior = await tx.get(`SELECT 1 FROM ${prefix}signals WHERE run_id = ? AND signal = ? AND key = ?`, ...key);
		if (!prior) throw new Error("Could not save signal");
		return "duplicate" as const;
	}
	if (row.status === "suspended" && row.waiting_signals_json !== null) {
		const subs = decodeSignalSubscriptions(row.waiting_signals_json);
		if (subs.some((s) => s.signal === options.signal && s.key === options.key)) {
			const queued = await tx.runCounted(
				`UPDATE ${prefix}runs
				 SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = ?
				 WHERE run_id = ? AND status = 'suspended'`,
				now,
				options.runId,
			);
			if (!queued) throw new Error("Could not wake the run for this signal");
		}
	}
	return "delivered" as const;
}

export async function takeSignal<T extends EngineJsonValue>(
	tx: SqliteExecutor,
	{
		prefix,
		runId,
		stepKey,
		subscriptions,
		deadlineMs,
		now,
		signals,
	}: {
		readonly prefix: string;
		readonly runId: string;
		readonly stepKey: string;
		readonly subscriptions: readonly SignalSubscription[];
		readonly deadlineMs: number | undefined;
		readonly now: number;
		readonly signals: WorkflowDefinition["signals"];
	},
): Promise<{ wake: SignalWake<T>; entry: JournalRow } | "consumed" | undefined> {
	const recordWake = async (wake: SignalWake) => {
		const entry: JournalRow = {
			run_id: runId,
			step_key: stepKey,
			kind: "signal",
			activity: null,
			status: "ok",
			value_json: JSON.stringify(wake),
			created_at: now,
		};
		const recorded = await tx.runCounted(
			`INSERT OR IGNORE INTO ${prefix}journal (run_id, step_key, kind, status, value_json, created_at)
		 VALUES (?, ?, 'signal', 'ok', ?, ?)`,
			runId,
			stepKey,
			entry.value_json,
			now,
		);
		if (!recorded) throw new Error("Could not save the signal checkpoint");

		if (wake.kind === "signal") {
			await tx.run(`DELETE FROM ${prefix}signal_waits WHERE run_id = ? AND step_key = ?`, runId, stepKey);
		}
		return { wake: readSignalWake<T>(wake, subscriptions), entry };
	};
	const decodeSignalValue = (sub: SignalSubscription, payloadJson: string, validated: number): EngineJsonValue => {
		const parsed = parseJson(payloadJson);
		const validator = validated === 1 ? undefined : signals?.find((entry) => entry.name === sub.signal);
		if (validator === undefined) return parsed;
		try {
			return cloneJson(validator.parse(parsed));
		} catch (error) {
			throw new SignalValidationError(extractErrorMeta(error).message, {
				signal: sub.signal,
				key: sub.key,
				runId,
			});
		}
	};
	let available: { sub: SignalSubscription; payload_json: string; validated: number } | undefined;
	let consumed = 0;
	for (const sub of subscriptions) {
		const found = await tx.get<{
			payload_json: string;
			validated: number;
			consumed: number;
			consumed_by: string | null;
			created_at: number;
		}>(
			`SELECT payload_json, validated, consumed, consumed_by, created_at FROM ${prefix}signals
			 WHERE run_id = ? AND signal = ? AND key = ?`,
			runId,
			sub.signal,
			sub.key,
		);
		if (!found) continue;
		if (found.consumed) {
			if (found.consumed_by === stepKey) {
				return recordWake({
					kind: "signal",
					...sub,
					value: decodeSignalValue(sub, found.payload_json, found.validated),
				});
			}
			consumed++;
		} else if (!available && (deadlineMs === undefined || found.created_at < deadlineMs)) {
			available = { sub, payload_json: found.payload_json, validated: found.validated };
		}
	}
	if (available) {
		const { sub, payload_json, validated } = available;
		const value = decodeSignalValue(sub, payload_json, validated);
		const claimed = await tx.runCounted(
			`UPDATE ${prefix}signals SET consumed = 1, consumed_by = ?
			 WHERE run_id = ? AND signal = ? AND key = ?`,
			stepKey,
			runId,
			sub.signal,
			sub.key,
		);
		if (!claimed) throw new Error("Could not consume the signal");
		return recordWake({ kind: "signal", ...sub, value });
	}
	if (deadlineMs === undefined && consumed === subscriptions.length) return "consumed";
	for (const sub of subscriptions) {
		const saved = await tx.runCounted(
			`INSERT INTO ${prefix}signal_waits (run_id, signal, key, step_key, deadline_ms) VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(run_id, signal, key, step_key) DO UPDATE SET deadline_ms = excluded.deadline_ms`,
			runId,
			sub.signal,
			sub.key,
			stepKey,
			deadlineMs ?? null,
		);
		if (!saved) throw new Error("Could not save the signal wait");
	}
	if (deadlineMs !== undefined && deadlineMs <= now) {
		return recordWake({ kind: "timeout" });
	}
	return undefined;
}
