import { cloneJson, parseJson } from "@tome/spine/json";
import { assertRunId, isEngineKey } from "./run-record.ts";
import {
	decodeJournalEntry,
	journalKinds,
	storedInteger,
	type SqlNumber,
	type PersistedJournalRow,
	type PersistedRunRow,
} from "./persisted-records.ts";
import { workflowRevision } from "./workflow-revision.ts";
import type { WorkflowDefinition, WorkflowMigrationContext, WorkflowMigrationResult } from "./durable-engine.ts";

export type MigrateRunOptions = {
	readonly toVersion: number;
	readonly migrate: (context: WorkflowMigrationContext) => WorkflowMigrationResult;
};

const validJournalKinds = new Set<string>(journalKinds);

export function encodeSignalSchemas(def: WorkflowDefinition | undefined): string | null {
	if (!def?.signals || def.signals.length === 0) return null;
	return JSON.stringify(
		def.signals.map((entry) => ({
			name: entry.name,
			...(entry.version === undefined ? {} : { version: entry.version }),
		})),
	);
}

/** Validate replacement history before changing stored run state. */
export function validateWorkflowMigration(migrated: WorkflowMigrationResult): ReadonlySet<string> {
	return captureMigration(migrated).seenKeys;
}

function captureMigration(result: WorkflowMigrationResult): {
	migrated: WorkflowMigrationResult;
	seenKeys: ReadonlySet<string>;
} {
	if (!result || typeof result !== "object" || Array.isArray(result))
		throw new TypeError("Workflow migration must return an object");
	if (result instanceof Promise || typeof Object.getOwnPropertyDescriptor(result, "then")?.value === "function") {
		// Report the synchronous contract violation even if the accidental promise later rejects.
		void Promise.resolve(result).catch(() => undefined);
		throw new TypeError("Workflow migration must return synchronously");
	}
	const migrated = cloneJson(result);
	if (migrated.journal !== undefined && !Array.isArray(migrated.journal))
		throw new TypeError("Workflow migration journal must be an array");
	if (migrated.signals !== undefined && !Array.isArray(migrated.signals))
		throw new TypeError("Workflow migration signals must be an array");
	const seenSignals = new Set<string>();
	for (const entry of migrated.signals ?? []) {
		if (!isEngineKey(entry.signal)) {
			throw new Error("Migrated signal entry name must be a non-empty string");
		}
		if (!isEngineKey(entry.key)) {
			throw new Error(`Migrated signal entry "${entry.signal}" key must be a non-empty string`);
		}
		if (entry.createdAt !== undefined && !Number.isSafeInteger(entry.createdAt))
			throw new TypeError("Migrated signal timestamp must be a safe integer");
		const pair = JSON.stringify([entry.signal, entry.key]);
		if (seenSignals.has(pair)) {
			throw new Error(`Migrated signals contain duplicate (${entry.signal}, ${entry.key})`);
		}
		seenSignals.add(pair);
	}

	const seenKeys = new Set<string>();
	for (const entry of migrated.journal ?? []) {
		if (!isEngineKey(entry.stepKey)) {
			throw new Error("Migrated journal entry stepKey must be a non-empty string");
		}
		if (entry.activity !== undefined && !isEngineKey(entry.activity))
			throw new TypeError("Migrated activity must be non-empty Unicode text without NUL");
		if (entry.stepKey.startsWith("version:") && (entry.kind !== "version" || entry.status !== "ok"))
			throw new TypeError(`Invalid version gate entry "${entry.stepKey}"`);
		if (!validJournalKinds.has(entry.kind)) {
			throw new Error(`Migrated journal entry "${entry.stepKey}" has invalid kind "${entry.kind}"`);
		}
		if (entry.status !== "ok" && entry.status !== "err") {
			throw new Error(`Migrated journal entry "${entry.stepKey}" has invalid status "${String(entry.status)}"`);
		}
		if (seenKeys.has(entry.stepKey)) {
			throw new Error(`Migrated journal contains duplicate stepKey "${entry.stepKey}"`);
		}
		seenKeys.add(entry.stepKey);
	}

	return { migrated, seenKeys };
}

/** Validate an operator's upgrade request before locking the run, then check its locked state. */
export function prepareRunMigration(runId: string, { toVersion, migrate }: MigrateRunOptions) {
	assertRunId(runId);
	if (!Number.isSafeInteger(toVersion) || toVersion < 1)
		throw new Error("Target workflow version must be a positive integer");

	return {
		toVersion,
		migrate,
		applies(
			row: Pick<PersistedRunRow<SqlNumber>, "status" | "version" | "workflow">,
			registered: ReadonlyMap<number, WorkflowDefinition> | undefined,
		) {
			if (row.status !== "queued" && row.status !== "suspended") {
				throw new Error(
					`Cannot migrate run ${runId} in status "${row.status}"; only queued or suspended runs can be migrated`,
				);
			}
			if (storedInteger(row.version) === toVersion) return false;
			if (registered && !registered.has(toVersion))
				throw new Error(`Target workflow version ${toVersion} is not registered for "${row.workflow}"`);
			return true;
		},
	};
}

/** Decode stored history before calling a migration. Return a detached change set for one transaction. */
export async function buildWorkflowMigration(
	row: Pick<
		PersistedRunRow<SqlNumber>,
		"run_id" | "workflow" | "version" | "input_json" | "definition_revision" | "signal_schemas_json" | "supervision"
	>,
	journalRows: readonly PersistedJournalRow<SqlNumber>[],
	signalRows: readonly { signal: string; key: string; payload_json: string; created_at: SqlNumber }[],
	{
		migrate,
		toVersion,
		targetDefinition,
	}: MigrateRunOptions & { readonly targetDefinition: () => WorkflowDefinition | undefined },
) {
	const createdAtByKey = new Map<string, number>();
	const journal = journalRows.map((entry) => {
		const { runId, createdAt, ...step } = decodeJournalEntry(entry);
		if (runId !== row.run_id) throw new TypeError("Migration received history for a different run");
		createdAtByKey.set(step.stepKey, createdAt);
		return step;
	});
	const result = migrate({
		runId: row.run_id,
		workflow: row.workflow,
		fromVersion: storedInteger(row.version),
		toVersion,
		input: parseJson(row.input_json),
		journal,
		signals: signalRows.map((entry) => ({
			signal: entry.signal,
			key: entry.key,
			payload: parseJson(entry.payload_json),
			createdAt: storedInteger(entry.created_at),
		})),
	});
	const { migrated, seenKeys } = captureMigration(result);
	const target = targetDefinition();
	return {
		migrated,
		seenKeys,
		createdAtByKey,
		nextInputJson: migrated.input === undefined ? row.input_json : JSON.stringify(migrated.input),
		revision: target ? await workflowRevision(target) : row.definition_revision,
		nextSignalSchemasJson: target ? encodeSignalSchemas(target) : row.signal_schemas_json,
		nextSupervision: target?.supervision ?? row.supervision,
	};
}
