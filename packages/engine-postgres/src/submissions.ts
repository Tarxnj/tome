import { entryAt, historyWhere } from "./entry-history.ts";
import { readIdempotency, writeIdempotency } from "./idempotency.ts";
import {
	parseSettleResult,
	parseActiveRun,
	admitNewSubmission,
	duplicateAdmission,
	blocksContinuation,
	buildInputEntry,
	cloneJson,
	isStaleWriteTx,
	parseEntryEdits,
	nextChainedRunId,
	planQueuedInputs,
	validateSubmissionDraft,
	validateStorageKey,
} from "@tome/agent/store/records";
import { type PgConversationRow, type PgSubmissionRow, decodeSubmission } from "./conversation-records.ts";
import {
	submissionId as parseSubmissionId,
	type ActiveRunRecord,
	type AdmitResult,
	type ConversationId,
	type EntryDraft,
	type EntryId,
	type EntryRecord,
	type ForkStatePolicy,
	type SettleRunOptions,
	type SettleRunResult,
	type SettledSubmissionRecord,
	type SubmissionDraft,
	type SubmissionId,
	type SubmissionRecord,
	type SubmissionStateStore,
} from "@tome/agent";
import { snapshotStateOptions } from "./conversation-state.ts";
import type { JsonValue } from "@tome/spine/json";
import type { PostgresDatabase, PostgresExecutor } from "./database.ts";

export type SubmissionStore = {
	appendEntryTx(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		draft: EntryDraft,
		now: number,
	): Promise<EntryRecord>;
	bumpRevisionTx(tx: PostgresExecutor): Promise<number>;
	readonly db: PostgresDatabase;
	writeTransaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T>;
	emitCommit(): void;
	getStateTx<T = JsonValue>(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
	): Promise<T | undefined>;
	latestHeadMarkerTx(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined>;
	lockConversationTx(tx: PostgresExecutor, id: ConversationId): Promise<PgConversationRow>;
	nextCounterTx(tx: PostgresExecutor, name: string): Promise<number>;
	readonly prefix: string;
	putActiveRunTx(tx: PostgresExecutor, conversationId: ConversationId, active: ActiveRunRecord | null): Promise<void>;
	putStateTx<T>(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<void>;
	putSubmissionTx(tx: PostgresExecutor, record: SubmissionRecord): Promise<void>;
	updateStateTx<T = JsonValue>(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<T | undefined>;
};

export function writeHistory(host: SubmissionStore, tx: PostgresExecutor, conversationId: ConversationId) {
	return {
		head: () => host.latestHeadMarkerTx(tx, conversationId),
		async editsAfter(tail: EntryId) {
			const { sql, params, bind } = await historyWhere(tx, host.prefix, conversationId);
			const { rows } = await tx.query<{ edits_json: string }>(
				`SELECT edits_json FROM ${host.prefix}entries WHERE ${sql} AND id > ${bind(tail)} AND edits_json IS NOT NULL`,
				params,
			);
			return rows.flatMap((row) => parseEntryEdits(row.edits_json));
		},
	};
}

export async function admitSubmission(
	host: SubmissionStore,
	tx: PostgresExecutor,
	conversationId: ConversationId,
	draft: SubmissionDraft,
	options: { readonly now: number; readonly runIdFactory: () => string },
	beforeAdmit?: (stateStore: SubmissionStateStore) => Promise<void>,
): Promise<{ readonly result: AdmitResult; readonly changed: boolean }> {
	const convRow = await host.lockConversationTx(tx, conversationId);
	validateSubmissionDraft(draft, options.now);
	if (draft.requestId !== undefined) {
		const existingRow = (
			await tx.query<PgSubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = $1 AND request_id = $2`,
				[conversationId, draft.requestId],
			)
		).rows[0];
		if (existingRow) {
			const sub = decodeSubmission(existingRow);
			const entry =
				sub.entryId === undefined ? undefined : (await entryAt(tx, host.prefix, conversationId, sub.entryId)).entry;
			return { result: duplicateAdmission(sub, entry ? { entry } : {}, draft.type), changed: false };
		}
	}

	if (beforeAdmit) {
		await beforeAdmit({
			getState: (cid, ns, opts) => host.getStateTx(tx, cid, ns, opts),
			putState: (cid, ns, val, opts) => host.putStateTx(tx, cid, ns, cloneJson(val), snapshotStateOptions(opts)),
			updateState: (cid, ns, updater, opts) => host.updateStateTx(tx, cid, ns, updater, snapshotStateOptions(opts)),
		});
	}

	const active = convRow.active_run_json === null ? undefined : parseActiveRun(convRow.active_run_json);
	const id = parseSubmissionId(await host.nextCounterTx(tx, "submission_id"));

	const save = (record: SubmissionRecord) => host.putSubmissionTx(tx, record);
	const result = await admitNewSubmission({
		id,
		conversationId,
		draft,
		active,
		now: options.now,
		runIdFactory: () => options.runIdFactory(),
		allocateRunId: "beforeInput",
		...writeHistory(host, tx, conversationId),
		async queued() {
			const { rows } = await tx.query<PgSubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = $1 AND status = 'queued' ORDER BY id ASC FOR UPDATE`,
				[conversationId],
			);
			return rows.map(decodeSubmission);
		},
		append: (entry) => host.appendEntryTx(tx, conversationId, entry, options.now),
		insert: save,
		update: save,
		activate: (run) => host.putActiveRunTx(tx, conversationId, run),
	});
	await host.bumpRevisionTx(tx);
	return { result, changed: true };
}

export async function settleConversationRun(
	host: SubmissionStore,
	conversationId: ConversationId,
	rawOptions: SettleRunOptions,
): Promise<SettleRunResult> {
	const options = cloneJson(rawOptions);
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	const { result, changed } = await host.writeTransaction(async (tx) => {
		const convRow = await host.lockConversationTx(tx, conversationId);
		const idKey = options.idempotencyKey === undefined ? undefined : `${conversationId}:${options.idempotencyKey}`;
		if (idKey !== undefined) {
			const hit = await readIdempotency(tx, host.prefix, "settle", idKey);
			if (hit) return { result: parseSettleResult(hit.result_json), changed: false };
		}
		const active = convRow.active_run_json === null ? undefined : parseActiveRun(convRow.active_run_json);
		const ownsRun = active?.runId === options.runId;
		const settled: SettledSubmissionRecord[] = [];
		const allSubs = (
			await tx.query<PgSubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = $1 AND status IN ('queued', 'placed') ORDER BY id ASC FOR UPDATE`,
				[conversationId],
			)
		).rows.map(decodeSubmission);

		const appendedEntries: EntryRecord[] = [];
		const applyWrites = async (queued: readonly SubmissionRecord[], stopBefore?: SubmissionId) => {
			for (const sub of queued) {
				if (sub.id === stopBefore) break;
				if (sub.draft.type !== "write") continue;
				if (await isStaleWriteTx(writeHistory(host, tx, conversationId), sub.draft)) {
					const stale: SettledSubmissionRecord = {
						...sub,
						status: "unanswered",
						settlement: { status: "unanswered", reason: "stale" },
					};
					await host.putSubmissionTx(tx, stale);
					settled.push(stale);
					continue;
				}
				const entry = await host.appendEntryTx(tx, conversationId, sub.draft.entry, options.now);
				const done: SettledSubmissionRecord = {
					...sub,
					status: "done",
					entryId: entry.id,
					settlement: { status: "done", entryId: entry.id },
				};
				await host.putSubmissionTx(tx, done);
				settled.push(done);
				appendedEntries.push(entry);
			}
		};
		const finish = async (result: SettleRunResult) => {
			if (idKey !== undefined) {
				await writeIdempotency(tx, host.prefix, "settle", idKey, JSON.stringify(result));
			}
			await host.bumpRevisionTx(tx);
			return { result, changed: true };
		};

		if (ownsRun && options.settlement.status === "done" && options.continuation !== undefined) {
			const queued = allSubs.filter((s) => s.status === "queued");
			if (!queued.some(blocksContinuation)) {
				const continuation = buildInputEntry({ type: "input", content: options.continuation }, options.now);
				await applyWrites(queued);
				appendedEntries.push(await host.appendEntryTx(tx, conversationId, continuation, options.now));
				return finish({ settled, appendedEntries, continued: true });
			}
		}

		for (const sub of allSubs) {
			if (sub.status === "placed" && sub.runId === options.runId) {
				const done: SettledSubmissionRecord = {
					...sub,
					status: options.settlement.status,
					settlement: options.settlement,
				};
				await host.putSubmissionTx(tx, done);
				settled.push(done);
			}
		}

		const retained = ownsRun && options.retainActiveRun === true;
		if (ownsRun && !retained) {
			await host.putActiveRunTx(tx, conversationId, null);
			await tx.query(`DELETE FROM ${host.prefix}progress WHERE conversation_id = $1 AND run_id = $2`, [
				conversationId,
				options.runId,
			]);
		}

		let nextRun: SettleRunResult["nextRun"];
		if (ownsRun && !retained) {
			const queued = allSubs.filter((s) => s.status === "queued");
			const { inputs, withdrawn, stopBefore } = planQueuedInputs(queued, options);
			for (const sub of withdrawn) {
				await host.putSubmissionTx(tx, sub);
				settled.push(sub);
			}
			await applyWrites(queued, stopBefore);
			const [first, ...rest] = inputs;
			if (first !== undefined) {
				const runId = nextChainedRunId(conversationId, first.id);
				const place = async (input: (typeof inputs)[number]) => {
					const entry = await host.appendEntryTx(
						tx,
						conversationId,
						buildInputEntry(input.draft, options.now),
						options.now,
					);
					const submission: SubmissionRecord = { ...input, status: "placed", entryId: entry.id, runId };
					await host.putSubmissionTx(tx, submission);
					return { submission, entry };
				};
				const head = await place(first);
				const entries = [head.entry];
				for (const input of rest) entries.push((await place(input)).entry);
				nextRun = { runId, ...head, ...(entries.length > 1 ? { entries } : {}) };
				await host.putActiveRunTx(tx, conversationId, {
					runId,
					pendingDispatch: { parentRunId: options.runId },
					startedAt: options.now,
					turn: 0,
					submissions: inputs.map((s) => s.id),
					firstEntryId: head.entry.id,
				});
			}
		}

		return finish({
			settled,
			...(retained ? { retainedActiveRun: true } : {}),
			...(appendedEntries.length > 0 ? { appendedEntries } : {}),
			...(nextRun === undefined ? {} : { nextRun }),
		});
	});
	if (changed) host.emitCommit();
	return result;
}
