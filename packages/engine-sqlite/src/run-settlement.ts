import {
	decodeCandidateOutcome,
	decodeCancellationRequest,
	type RunOutcome,
	type RunTerminalParticipant,
} from "@tome/core/engine";
import { copyJson } from "@tome/kit/json";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { wakeChildWaiters } from "./child-waits.ts";
import { isSettledStatus, type RunRow } from "./engine-records.ts";

export interface CancellationEffects {
	readonly settledImmediately: { readonly runId: string; readonly reason: string }[];
	readonly needsExecution: string[];
}

export interface RunSettlement extends CancellationEffects {
	readonly effectiveOutcome: RunOutcome;
	readonly completing: boolean;
}

export function readyToSettleSql(prefix: string): string {
	return `p.status = 'completing' AND NOT EXISTS (
		SELECT 1 FROM ${prefix}runs c
		WHERE p.supervision = 'drain' AND c.parent_run_id = p.run_id
		  AND c.parent_close_policy = 'cancel' AND c.status NOT IN ('completed', 'failed', 'cancelled')
	)`;
}

export function cancelsOwnedChildren(row: RunRow, outcome: RunOutcome): boolean {
	// Runs admitted before explicit manual supervision keep their stored null policy.
	return outcome.status !== "completed" || row.supervision === "manual";
}

export class SqliteRunSettlement {
	readonly #p: string;
	readonly #terminalParticipants: readonly RunTerminalParticipant[];
	readonly #transactionOwner: object;

	constructor(prefix: string, participants: readonly RunTerminalParticipant[], owner: object) {
		this.#p = prefix;
		this.#terminalParticipants = participants;
		this.#transactionOwner = owner;
	}

	async #beforeTerminal(
		sql: SqliteExecutor,
		row: Pick<RunRow, "run_id" | "workflow" | "parent_run_id">,
		outcome: RunOutcome,
	): Promise<void> {
		for (const participant of this.#terminalParticipants) {
			await participant.beforeTerminal(
				{
					runId: row.run_id,
					workflow: row.workflow,
					...(row.parent_run_id === null ? {} : { parentRunId: row.parent_run_id }),
					outcome,
				},
				{ kind: "sqlite", sql, owner: this.#transactionOwner },
			);
		}
	}

	async #needsTerminalDrain(tx: SqliteExecutor, row: RunRow): Promise<boolean> {
		// Save the outcome before a fallible terminal hook so recovery never reruns the body.
		if (this.#terminalParticipants.length > 0) return true;
		if (row.supervision !== "drain") return false;
		return !!(await tx.get(
			`SELECT 1 FROM ${this.#p}runs WHERE parent_run_id = ? AND parent_close_policy = 'cancel'
			AND status NOT IN ('completed', 'failed', 'cancelled') LIMIT 1`,
			row.run_id,
		));
	}

	async settle(
		tx: SqliteExecutor,
		row: RunRow,
		outcome: RunOutcome,
		now: number,
		childReason = "Parent run ended",
	): Promise<RunSettlement> {
		const runId = row.run_id;
		const effectiveOutcome: RunOutcome =
			decodeCancellationRequest(row) ??
			(outcome.status === "completed"
				? { status: "completed", value: copyJson(outcome.value, { omitUndefinedProperties: true }) }
				: outcome);
		const completing = await this.#needsTerminalDrain(tx, row);
		if (completing) {
			const changed = await tx.runCounted(
				`UPDATE ${this.#p}runs SET status = 'completing', completion_json = ?,
                 lease_owner = NULL, lease_expires_at = NULL, wake_at = NULL, waiting_signals_json = NULL, updated_at = ?
                 WHERE run_id = ? AND status = 'running' AND lease_owner IS ? AND lease_epoch = ?`,
				JSON.stringify(effectiveOutcome),
				now,
				runId,
				row.lease_owner,
				row.lease_epoch,
			);
			if (changed === 0) throw new Error("Run changed during settlement");
			await tx.run(`DELETE FROM ${this.#p}waiters WHERE waiter_run_id = ?`, runId);
		} else {
			await this.#finish(tx, row, effectiveOutcome, now);
		}
		const children = cancelsOwnedChildren(row, effectiveOutcome)
			? await this.cancelTree(tx, runId, childReason, now, false)
			: { settledImmediately: [], needsExecution: [] };
		return { completing, effectiveOutcome, ...children };
	}

	async drain(tx: SqliteExecutor, runId: string, now: () => number) {
		const row = await tx.get<RunRow>(
			`SELECT p.* FROM ${this.#p}runs p WHERE p.run_id = ? AND ${readyToSettleSql(this.#p)}`,
			runId,
		);
		if (!row) return undefined;
		if (row.completion_json === null) throw new Error(`Completing run ${row.run_id} has no candidate outcome`);
		const result = decodeCancellationRequest(row) ?? decodeCandidateOutcome(row.completion_json);

		await this.#finish(tx, row, result, now());
		return result;
	}

	async #finish(tx: SqliteExecutor, row: RunRow, outcome: RunOutcome, now: number) {
		await this.#beforeTerminal(tx, row, outcome);
		const changed = await tx.runCounted(
			`UPDATE ${this.#p}runs SET status = ?, output_json = ?, error_json = ?, cancel_reason = ?, cancel_requested = ?,
             completion_json = NULL, concurrency_acquired = 0, lease_owner = NULL, lease_expires_at = NULL,
             wake_at = NULL, waiting_signals_json = NULL, updated_at = ?, settled_at = ?
             WHERE run_id = ? AND status = ? AND lease_owner IS ? AND lease_epoch = ?`,
			outcome.status,
			outcome.status === "completed" ? JSON.stringify(outcome.value) : null,
			outcome.status === "failed" ? JSON.stringify(outcome.error) : null,
			outcome.status === "cancelled" ? (outcome.reason ?? row.cancel_reason) : row.cancel_reason,
			outcome.status === "cancelled" ? 1 : row.cancel_requested,
			now,
			now,
			row.run_id,
			row.status,
			row.lease_owner,
			row.lease_epoch,
		);
		if (changed === 0) throw new Error("Run changed during settlement");
		await this.#releaseWaiters(tx, row.run_id, outcome, now);
	}

	async #releaseWaiters(tx: SqliteExecutor, runId: string, outcome: RunOutcome, now: number) {
		await wakeChildWaiters(tx, this.#p, runId, outcome, now);
		await tx.run(`DELETE FROM ${this.#p}waiters WHERE target_run_id = ? OR waiter_run_id = ?`, runId, runId);
		await tx.run(
			`DELETE FROM ${this.#p}signal_waits WHERE run_id = ? AND step_key NOT IN (SELECT step_key FROM ${this.#p}journal WHERE run_id = ?)`,
			runId,
			runId,
		);
	}

	async cancelTree(
		tx: SqliteExecutor,
		rootRunId: string,
		reason: string,
		now: number,
		includeRoot: boolean,
	): Promise<CancellationEffects> {
		const settledImmediately: CancellationEffects["settledImmediately"] = [];
		const needsExecution: CancellationEffects["needsExecution"] = [];
		const deferChildHooks = !includeRoot && this.#terminalParticipants.length > 0;
		const queue: RunRow[] = [];
		const visited = new Set([rootRunId]);
		const enqueueChildren = async (parentId: string) => {
			const children = await tx.all<RunRow>(
				`SELECT * FROM ${this.#p}runs
				 WHERE parent_run_id = ? AND parent_close_policy = 'cancel'
				   AND status NOT IN ('completed', 'failed', 'cancelled')`,
				parentId,
			);
			for (const child of children) {
				if (visited.has(child.run_id)) continue;
				visited.add(child.run_id);
				queue.push(child);
			}
			return children.length > 0;
		};
		if (includeRoot) {
			const root = await tx.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, rootRunId);
			if (root && !isSettledStatus(root.status)) queue.push(root);
		} else {
			await enqueueChildren(rootRunId);
		}

		for (const target of queue) {
			const hasChildren = await enqueueChildren(target.run_id);
			if (target.status === "queued" && target.lease_epoch === 0) {
				const effectiveReason = target.cancel_reason ?? reason;
				const outcome = { status: "cancelled", reason: effectiveReason } as const;
				if (deferChildHooks || (target.supervision === "drain" && hasChildren)) {
					const saved = await tx.runCounted(
						`UPDATE ${this.#p}runs SET status = 'completing', completion_json = ?, cancel_requested = 1,
							cancel_reason = ?, updated_at = ? WHERE run_id = ?`,
						JSON.stringify(outcome),
						effectiveReason,
						now,
						target.run_id,
					);
					if (!saved) throw new Error("Could not save pending cancellation");
					needsExecution.push(target.run_id);
				} else {
					await this.#finish(tx, target, outcome, now);
					settledImmediately.push({ runId: target.run_id, reason: effectiveReason });
				}
				continue;
			}

			const requested = await tx.runCounted(
				`UPDATE ${this.#p}runs
				 SET cancel_requested = 1, cancel_reason = COALESCE(cancel_reason, ?),
				     status = CASE WHEN status = 'suspended' THEN 'queued' ELSE status END,
				     wake_at = CASE WHEN status = 'suspended' THEN NULL ELSE wake_at END,
				     waiting_signals_json = CASE WHEN status = 'suspended' THEN NULL ELSE waiting_signals_json END,
				     updated_at = ?
				 WHERE run_id = ? AND status NOT IN ('completed', 'failed', 'cancelled')`,
				reason,
				now,
				target.run_id,
			);
			if (!requested) throw new Error("Could not request cancellation");
			needsExecution.push(target.run_id);
		}

		return { settledImmediately, needsExecution };
	}
}
