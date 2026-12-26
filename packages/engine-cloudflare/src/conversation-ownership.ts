import { assertRunId, readTrace } from "@tome/core/engine";
import { cloneJson, parseJson, isRecord } from "@tome/spine/json";
import type { SqliteDatabase } from "@tome/spine/sqlite";
import type { CloudflareWorkflowPayload } from "./workflow-bindings.ts";

type Admission = { readonly runId: string; readonly pending?: CloudflareWorkflowPayload };

/** An authorized coordinator lists metadata only, without prompts, event payloads or tool arguments. */
export interface CoordinatedTask {
	readonly runId: string;
	readonly workflow: string;
	readonly parentRunId?: string;
	readonly parentClosePolicy?: "cancel" | "abandon";
	readonly conversationId?: number;
	readonly closing: boolean;
}
/** Share one coordinator across clients and handlers, for example through a Durable Object RPC stub. */
export interface CloudflareOwnership {
	accepting(runId: string): Promise<boolean>;
	listTasks?(): Promise<readonly CoordinatedTask[]>;
	/** A settled owner can identify an already dispatched turn when retrying an interrupted admission. */
	reserve(runId: string, params: CloudflareWorkflowPayload, settledOwner?: string): Promise<Admission>;
	started(runId: string): Promise<void>;
	/** While termination is pending, reject new children but keep the task visible until a final seal. */
	seal(runId: string, phase?: "terminating"): Promise<readonly Admission[]>;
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
		journalVersion,
		managedOwnership,
		concurrencyKey,
	} = value;
	if (
		(version !== undefined && (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1)) ||
		(parentRunId !== undefined && typeof parentRunId !== "string") ||
		(parentClosePolicy !== undefined && parentClosePolicy !== "cancel" && parentClosePolicy !== "abandon") ||
		(definitionRevision !== undefined && typeof definitionRevision !== "string") ||
		(journalVersion !== undefined && journalVersion !== 2) ||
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
			...(journalVersion !== undefined && { journalVersion }),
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
 CREATE INDEX IF NOT EXISTS tome_workflow_children ON tome_workflow_ownership(owner_id,run_id);
 CREATE TABLE IF NOT EXISTS tome_workflow_tasks(
 run_id TEXT PRIMARY KEY REFERENCES tome_workflow_ownership(run_id),workflow TEXT NOT NULL,
 parent TEXT,policy TEXT,conversation INTEGER);
 CREATE INDEX IF NOT EXISTS tome_workflow_task_parents ON tome_workflow_tasks(parent,policy)`);
	const accepting = "SELECT 1 FROM tome_workflow_ownership WHERE run_id=? AND sealed=0";
	return {
		async listTasks() {
			const tasks = await db.all<{
				runId: string;
				workflow: string;
				parent: string | null;
				policy: "cancel" | "abandon" | null;
				conversation: number | null;
				sealed: number;
			}>(
				`SELECT t.run_id AS runId,workflow,parent,policy,conversation,sealed FROM tome_workflow_tasks t
   JOIN tome_workflow_ownership o ON o.run_id=t.run_id WHERE o.pending IS NULL ORDER BY t.run_id`,
			);
			return tasks.map(({ runId, workflow, parent, policy, conversation, sealed }) => ({
				runId,
				workflow,
				closing: !!sealed,
				...(parent !== null && { parentRunId: parent }),
				...(policy && { parentClosePolicy: policy }),
				...(conversation !== null && { conversationId: conversation }),
			}));
		},
		async accepting(runId) {
			assertRunId(runId);
			return !!(await db.get(accepting, runId));
		},
		async reserve(runId, request, settledOwner) {
			assertRunId(runId);
			if (settledOwner !== undefined) assertRunId(settledOwner);
			const params = cloneJson(request);
			if (params.version !== undefined && (!Number.isSafeInteger(params.version) || params.version < 1))
				throw new RangeError("Workflow version must be a positive safe integer");
			if (params.parentRunId !== undefined) assertRunId(params.parentRunId);
			return db.transaction(async (tx) => {
				const owner = params.parentClosePolicy === "cancel" ? (params.parentRunId ?? null) : null;
				const row = await tx.get<OwnerRow>("SELECT * FROM tome_workflow_ownership WHERE run_id=?", runId);
				if (row) {
					const retry = owner === null && row.pending === null && row.owner_id === settledOwner;
					if (row.owner_id !== owner && !retry)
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
				const id = isRecord(params.input) ? params.input.conversationId : undefined;
				await tx.run(
					"INSERT INTO tome_workflow_tasks(run_id,workflow,parent,policy,conversation) VALUES(?,?,?,?,?)",
					runId,
					params.workflow,
					params.parentRunId ?? null,
					params.parentClosePolicy ?? null,
					typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null,
				);
				return { runId, pending: params };
			});
		},
		async started(runId) {
			assertRunId(runId);
			await db.run("UPDATE tome_workflow_ownership SET pending=NULL WHERE run_id=?", runId);
		},
		async seal(runId, phase) {
			assertRunId(runId);
			return db.transaction(async (tx) => {
				await tx.run(
					"UPDATE tome_workflow_ownership SET sealed=?,pending=NULL WHERE run_id=?",
					phase === "terminating" ? 2 : 1,
					runId,
				);
				// Closing parents stay in the graph until all owned descendants have stopped.
				let id: string | null = runId;
				while (id !== null) {
					const removed: { parent: string | null } | undefined = await tx.get(
						`DELETE FROM tome_workflow_tasks WHERE run_id=?
 AND EXISTS (SELECT 1 FROM tome_workflow_ownership WHERE run_id=? AND sealed=1)
 AND NOT EXISTS(SELECT 1 FROM tome_workflow_tasks WHERE parent=? AND policy='cancel') RETURNING parent`,
						id,
						id,
						id,
					);
					id = removed?.parent ?? null;
				}
				return (
					await tx.all<OwnerRow>("SELECT * FROM tome_workflow_ownership WHERE owner_id=? ORDER BY run_id", runId)
				).map(admission);
			});
		},
	};
}
