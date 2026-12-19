import type { WorkflowDefinition, WorkflowMigrationContext, WorkflowMigrationResult } from "./durable-engine.ts";

export type MigrateRunOptions = {
	readonly toVersion: number;
	readonly migrate: (context: WorkflowMigrationContext) => WorkflowMigrationResult;
};

const validJournalKinds = new Set([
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
]);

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
	if (!migrated || typeof migrated !== "object" || Array.isArray(migrated))
		throw new TypeError("Workflow migration must return an object");
	if ("then" in migrated && typeof migrated.then === "function") {
		// Report the synchronous contract violation even if the accidental promise later rejects.
		void Promise.resolve(migrated).catch(() => undefined);
		throw new TypeError("Workflow migration must return synchronously");
	}
	if (migrated.journal !== undefined && !Array.isArray(migrated.journal))
		throw new TypeError("Workflow migration journal must be an array");
	if (migrated.signals !== undefined && !Array.isArray(migrated.signals))
		throw new TypeError("Workflow migration signals must be an array");
	const seenSignals = new Set<string>();
	for (const entry of migrated.signals ?? []) {
		if (typeof entry.signal !== "string" || entry.signal.length === 0) {
			throw new Error("Migrated signal entry name must be a non-empty string");
		}
		if (typeof entry.key !== "string" || entry.key.length === 0) {
			throw new Error(`Migrated signal entry "${entry.signal}" key must be a non-empty string`);
		}
		const pair = JSON.stringify([entry.signal, entry.key]);
		if (seenSignals.has(pair)) {
			throw new Error(`Migrated signals contain duplicate (${entry.signal}, ${entry.key})`);
		}
		seenSignals.add(pair);
	}

	const seenKeys = new Set<string>();
	for (const entry of migrated.journal ?? []) {
		if (typeof entry.stepKey !== "string" || entry.stepKey.length === 0) {
			throw new Error("Migrated journal entry stepKey must be a non-empty string");
		}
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

	return seenKeys;
}
