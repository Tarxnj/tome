import {
	parseDrainResult,
	parseActiveRun,
	buildInputEntry,
	isStaleWriteTx,
	selectQueuedInputs,
	validateStorageKey,
} from "@tome/agent/store/records";
import {
	ConversationNotFound,
	conversationId as parseConversationId,
	ResetEntry,
	type ActiveRunRecord,
	type ConversationId,
	type DrainBoundaryOptions,
	type DrainBoundaryResult,
	type EntryRecord,
	type SettledSubmissionRecord,
	type SubmissionId,
	type SubmissionRecord,
} from "@tome/agent";
import { type PgConversationRow, type PgSubmissionRow, decodeSubmission } from "./conversation-records.ts";
import { toNumber } from "./database.ts";
import { writeHistory } from "./submissions.ts";
import type { StoreHost } from "./store-host.ts";

export async function getActiveRun(
	host: StoreHost,
	conversationId: ConversationId,
): Promise<ActiveRunRecord | undefined> {
	const row = (
		await host.db.query<PgConversationRow>(`SELECT * FROM ${host.prefix}conversations WHERE id = $1`, [
			conversationId,
		])
	).rows[0];
	if (!row) throw new ConversationNotFound(conversationId);
	return row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
}

export async function clearActiveRun(host: StoreHost, conversationId: ConversationId, runId: string): Promise<boolean> {
	const cleared = await host.writeTransaction(async (tx) => {
		const row = await host.lockConversationTx(tx, conversationId);
		const active = row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
		if (!active || active.runId !== runId) return false;
		await host.putActiveRunTx(tx, conversationId, null);
		await host.bumpRevisionTx(tx);
		return true;
	});
	if (cleared) host.emitCommit();
	return cleared;
}

export async function acknowledgeRunDispatch(
	host: StoreHost,
	conversationId: ConversationId,
	runId: string,
): Promise<boolean> {
	const acked = await host.writeTransaction(async (tx) => {
		const row = (
			await tx.query<PgConversationRow>(`SELECT * FROM ${host.prefix}conversations WHERE id = $1 FOR UPDATE`, [
				conversationId,
			])
		).rows[0];
		if (!row || row.active_run_json === null) return { ok: false, changed: false };
		const active = parseActiveRun(row.active_run_json);
		if (active.runId !== runId) return { ok: false, changed: false };
		if (!active.pendingDispatch) return { ok: true, changed: false };
		const { pendingDispatch: _pending, ...next } = active;
		await host.putActiveRunTx(tx, conversationId, next);
		await host.bumpRevisionTx(tx);
		return { ok: true, changed: true };
	});
	if (acked.changed) host.emitCommit();
	return acked.ok;
}

export async function listPendingRunDispatches(
	host: StoreHost,
): Promise<readonly { readonly conversationId: ConversationId; readonly runId: string }[]> {
	const rows = (
		await host.db.query<{ id: number | string; active_run_json: string }>(
			`SELECT id, active_run_json FROM ${host.prefix}conversations WHERE active_run_json IS NOT NULL`,
		)
	).rows;
	const out: { readonly conversationId: ConversationId; readonly runId: string }[] = [];
	for (const row of rows) {
		const active = parseActiveRun(row.active_run_json);
		if (active.pendingDispatch) {
			out.push({ conversationId: parseConversationId(toNumber(row.id)), runId: active.runId });
		}
	}
	return out;
}

export async function getSubmission(host: StoreHost, id: SubmissionId): Promise<SubmissionRecord | undefined> {
	const row = (await host.db.query<PgSubmissionRow>(`SELECT * FROM ${host.prefix}submissions WHERE id = $1`, [id]))
		.rows[0];
	return row ? decodeSubmission(row) : undefined;
}

export async function abortSubmission(
	host: StoreHost,
	id: SubmissionId,
	options?: { readonly conversationId?: ConversationId },
): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
	const conversationId = options?.conversationId;
	const outcome = await host.writeTransaction(async (tx) => {
		const row = (
			await tx.query<PgSubmissionRow>(`SELECT * FROM ${host.prefix}submissions WHERE id = $1 FOR UPDATE`, [id])
		).rows[0];
		if (!row) return "not_found" as const;
		const sub = decodeSubmission(row);
		if (conversationId !== undefined && sub.conversationId !== conversationId) {
			return "not_found" as const;
		}
		if (sub.status === "done" || sub.status === "unanswered") return "settled" as const;
		if (sub.status === "placed") return "already_placed" as const;
		await host.putSubmissionTx(tx, {
			...sub,
			status: "unanswered",
			settlement: { status: "unanswered", reason: "aborted" },
		});
		await host.bumpRevisionTx(tx);
		return "aborted" as const;
	});
	if (outcome === "aborted") host.emitCommit();
	return outcome;
}

export async function drainBoundary(
	host: StoreHost,
	conversationId: ConversationId,
	request: DrainBoundaryOptions,
): Promise<DrainBoundaryResult> {
	const options = { ...request };
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	const { result, changed } = await host.writeTransaction(async (tx) => {
		const convRow = await host.lockConversationTx(tx, conversationId);
		const idKey = options.idempotencyKey === undefined ? undefined : `${conversationId}:${options.idempotencyKey}`;
		if (idKey !== undefined) {
			const hit = (
				await tx.query<{ result_json: string }>(
					`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = 'boundary' AND idempotency_key = $1`,
					[idKey],
				)
			).rows[0];
			if (hit) return { result: parseDrainResult(hit.result_json), changed: false };
		}
		const active = convRow.active_run_json === null ? undefined : parseActiveRun(convRow.active_run_json);
		const placed: SubmissionRecord[] = [];
		const entries: EntryRecord[] = [];
		const stale: SettledSubmissionRecord[] = [];
		let reset = false;

		if (!active || active.runId !== options.runId) {
			const empty: DrainBoundaryResult = { placed, entries, stale, reset };
			if (idKey !== undefined) {
				await tx.query(
					`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES ('boundary', $1, $2) ON CONFLICT DO NOTHING`,
					[idKey, JSON.stringify(empty)],
				);
			}
			return { result: empty, changed: false };
		}

		const queued = (
			await tx.query<PgSubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = $1 AND status = 'queued' ORDER BY id ASC FOR UPDATE`,
				[conversationId],
			)
		).rows.map(decodeSubmission);

		for (const sub of queued) {
			if (sub.draft.type !== "write") continue;
			if (await isStaleWriteTx(writeHistory(host, tx, conversationId), sub.draft)) {
				const settled: SettledSubmissionRecord = {
					...sub,
					status: "unanswered",
					settlement: { status: "unanswered", reason: "stale" },
				};
				await host.putSubmissionTx(tx, settled);
				stale.push(settled);
				continue;
			}
			const [entry] = await host.appendRawTx(tx, conversationId, [sub.draft.entry], options.now);
			if (!entry) throw new Error("Missing entry after append");
			entries.push(entry);
			const done: SettledSubmissionRecord = {
				...sub,
				status: "done",
				entryId: entry.id,
				runId: options.runId,
				settlement: { status: "done", entryId: entry.id },
			};
			await host.putSubmissionTx(tx, done);
			placed.push(done);
			if (ResetEntry.is(entry)) {
				reset = true;
				break;
			}
		}

		if (!reset) {
			const chosen = selectQueuedInputs(queued, options);
			const addedSubIds: SubmissionId[] = [];
			for (const sub of chosen) {
				const [entry] = await host.appendRawTx(
					tx,
					conversationId,
					[buildInputEntry(sub.draft, options.now)],
					options.now,
				);
				if (!entry) throw new Error("Missing entry after append");
				entries.push(entry);
				const updated: SubmissionRecord = { ...sub, status: "placed", entryId: entry.id, runId: options.runId };
				await host.putSubmissionTx(tx, updated);
				placed.push(updated);
				addedSubIds.push(sub.id);
			}
			if (addedSubIds.length > 0) {
				await host.putActiveRunTx(tx, conversationId, {
					...active,
					submissions: [...active.submissions, ...addedSubIds],
				});
			}
		}

		const out: DrainBoundaryResult = { placed, entries, stale, reset };
		if (idKey !== undefined) {
			await tx.query(
				`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES ('boundary', $1, $2) ON CONFLICT DO NOTHING`,
				[idKey, JSON.stringify(out)],
			);
		}
		const didChange = placed.length > 0 || entries.length > 0 || stale.length > 0;
		if (didChange) await host.bumpRevisionTx(tx);
		return { result: out, changed: didChange };
	});
	if (changed) host.emitCommit();
	return result;
}

export async function withdrawQueuedSubmissions(
	host: StoreHost,
	conversationId: ConversationId,
	reason: "aborted" | "failed",
): Promise<readonly SettledSubmissionRecord[]> {
	const withdrawn = await host.writeTransaction(async (tx) => {
		await host.lockConversationTx(tx, conversationId);
		const queued = (
			await tx.query<PgSubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = $1 AND status = 'queued' AND type = 'input' ORDER BY id ASC FOR UPDATE`,
				[conversationId],
			)
		).rows.map(decodeSubmission);
		const out: SettledSubmissionRecord[] = [];
		for (const sub of queued) {
			const done: SettledSubmissionRecord = {
				...sub,
				status: "unanswered",
				settlement: { status: "unanswered", reason },
			};
			await host.putSubmissionTx(tx, done);
			out.push(done);
		}
		if (out.length > 0) await host.bumpRevisionTx(tx);
		return out;
	});
	if (withdrawn.length > 0) host.emitCommit();
	return withdrawn;
}
