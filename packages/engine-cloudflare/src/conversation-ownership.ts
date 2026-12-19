import { readTrace } from "@tome/core/engine";
import { parseJson, isRecord } from "@tome/core/json";
import type { SqliteDatabase } from "@tome/core/sqlite";
import type { CloudflareWorkflowPayload } from "./workflow-bindings.ts";

type Admission = { readonly runId: string; readonly pending?: CloudflareWorkflowPayload };

/** Share one coordinator across clients and handlers, for example through a Durable Object RPC stub. */
export interface CloudflareOwnership {
	accepting(runId: string): Promise<boolean>;
	reserve(runId: string, params: CloudflareWorkflowPayload): Promise<Admission>;
	started(runId: string): Promise<void>;
	seal(runId: string): Promise<readonly Admission[]>;
}

type OwnerRow = { run_id: string; owner_id: string | null; pending: string | null };
function admission(row: OwnerRow): Admission {
	const { run_id: runId } = row;
	if (row.pending === null) return { runId };
	const value = parseJson(row.pending);
	if (!isRecord(value) || typeof value.workflow !== "string" || !("input" in value) || value.input === undefined)
		throw new TypeError("Invalid pending workflow");
	const {
		workflow,
		input,
		version,
		trace,
		parentRunId,
		parentClosePolicy,
		definitionRevision,
		managedOwnership,
		concurrencyKey,
	} = value;
	if (
		(version !== undefined && (typeof version !== "number" || !Number.isSafeInteger(version))) ||
		(parentRunId !== undefined && typeof parentRunId !== "string") ||
		(parentClosePolicy !== undefined && parentClosePolicy !== "cancel" && parentClosePolicy !== "abandon") ||
		(definitionRevision !== undefined && typeof definitionRevision !== "string") ||
		(managedOwnership !== undefined && managedOwnership !== true) ||
		(concurrencyKey !== undefined && typeof concurrencyKey !== "string")
	)
		throw new TypeError("Invalid pending workflow options");
	if ((parentClosePolicy === "cancel" ? (parentRunId ?? null) : null) !== row.owner_id)
		throw new Error("Invalid pending workflow owner");
	return {
		runId,
		pending: {
			workflow,
			input,
			...(version !== undefined && { version }),
			...(parentClosePolicy && { parentClosePolicy }),
			...(parentRunId !== undefined && { parentRunId }),
			...(definitionRevision !== undefined && { definitionRevision }),
			...(managedOwnership && { managedOwnership }),
			...(concurrencyKey !== undefined && { concurrencyKey }),
			...(trace !== undefined && { trace: readTrace(trace) }),
		},
	};
}

/** The pending payload allows a closing parent to finish an interrupted child dispatch. */
export async function openCloudflareOwnership(db: SqliteDatabase): Promise<CloudflareOwnership> {
	await db.exec(`CREATE TABLE IF NOT EXISTS tome_workflow_ownership (
 run_id TEXT PRIMARY KEY,owner_id TEXT,pending TEXT,sealed INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS tome_workflow_children ON tome_workflow_ownership(owner_id,run_id)`);
	const accepting = "SELECT 1 FROM tome_workflow_ownership WHERE run_id=? AND sealed=0";
	return {
		async accepting(runId) {
			return !!(await db.get(accepting, runId));
		},
		reserve(runId, params) {
			return db.transaction(async (tx) => {
				const owner = params.parentClosePolicy === "cancel" ? (params.parentRunId ?? null) : null;
				const row = await tx.get<OwnerRow>("SELECT * FROM tome_workflow_ownership WHERE run_id=?", runId);
				if (row) {
					if (row.owner_id !== owner)
						throw new Error(`Workflow ${runId} was already reserved with a different owner`);
					return admission(row);
				}
				if (owner !== null && !(await tx.get(accepting, owner)))
					throw new Error(`Workflow owner is closed: ${owner}`);
				await tx.run(
					"INSERT INTO tome_workflow_ownership(run_id,owner_id,pending) VALUES(?,?,?)",
					runId,
					owner,
					JSON.stringify(params),
				);
				return { runId, pending: params };
			});
		},
		async started(runId) {
			await db.run("UPDATE tome_workflow_ownership SET pending=NULL WHERE run_id=?", runId);
		},
		seal(runId) {
			return db.transaction(async (tx) => {
				await tx.run("UPDATE tome_workflow_ownership SET sealed=1,pending=NULL WHERE run_id=?", runId);
				return (
					await tx.all<OwnerRow>("SELECT * FROM tome_workflow_ownership WHERE owner_id=? ORDER BY run_id", runId)
				).map(admission);
			});
		},
	};
}
