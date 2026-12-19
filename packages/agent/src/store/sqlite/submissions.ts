import { parseSettleResult } from "../submission-validation.ts";
import { parseActiveRun } from "../record-validation.ts";
import { copyJson } from "@tome/core/json";
import type { SqliteExecutor } from "@tome/core/sqlite";
import {
	submissionId as parseSubmissionId,
	type ConversationId,
	type EntryId,
	type SubmissionId,
} from "../../conversations/record-ids.ts";
import type {
	ActiveRunRecord,
	EntryDraft,
	EntryRecord,
	SettledSubmissionRecord,
	SubmissionDraft,
	SubmissionRecord,
} from "../../conversations/conversation-records.ts";
import {
	admitNewSubmission,
	duplicateAdmission,
	blocksContinuation,
	buildInputEntry,
	isStaleWrite,
	selectQueuedInputs,
	validateSubmissionNotify,
	validateStorageKey,
} from "../submission-admission.ts";
import {
	decodeEntry,
	decodeSubmission,
	type ConvRow,
	type EntryRow,
	type SubmissionRow,
} from "./conversation-schema.ts";
import type { AdmitResult, SettleRunOptions, SettleRunResult } from "../conversation-store.ts";

export type SubmissionStore = {
	appendTx(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		drafts: readonly EntryDraft[],
		now: number,
	): Promise<EntryRecord[]>;
	chainInputsTx(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		inputs: ReturnType<typeof selectQueuedInputs>,
		now: number,
		parentRunId: string,
	): Promise<SettleRunResult["nextRun"]>;
	latestHeadTx(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined>;
	nextCounter(tx: SqliteExecutor, name: string): Promise<number>;
	readonly prefix: string;
	requireConvRow(tx: SqliteExecutor, id: ConversationId): Promise<ConvRow>;
	write<T>(operation: (sql: SqliteExecutor) => Promise<T>, notify?: boolean): Promise<T>;
};

export async function admitSubmission(
	host: SubmissionStore,
	conversationId: ConversationId,
	draft: SubmissionDraft,
	options: { readonly now: number; readonly runIdFactory: () => string },
): Promise<AdmitResult> {
	return host.write(async (tx) => {
		const conv = await host.requireConvRow(tx, conversationId);
		validateSubmissionNotify(draft);
		if (draft.requestId !== undefined) {
			validateStorageKey(draft.requestId, "Submission request ID");
			const existing = await tx.get<SubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND request_id = ?`,
				conversationId,
				draft.requestId,
			);
			if (existing) {
				const sub = decodeSubmission(existing);
				const entryRow =
					sub.entryId === undefined
						? undefined
						: await tx.get<EntryRow>(`SELECT * FROM ${host.prefix}entries WHERE id = ?`, sub.entryId);
				const entry = entryRow ? decodeEntry(entryRow) : undefined;
				return duplicateAdmission(sub, entry ? { entry } : {}, draft.type);
			}
		}

		const active: ActiveRunRecord | undefined =
			conv.active_run_json === null ? undefined : parseActiveRun(conv.active_run_json);
		const id = parseSubmissionId(await host.nextCounter(tx, "submission"));
		const draftJson = JSON.stringify(copyJson(draft, { omitUndefinedProperties: true }));

		return admitNewSubmission({
			id,
			conversationId,
			draft,
			active,
			now: options.now,
			runIdFactory: () => options.runIdFactory(),
			allocateRunId: "afterInput",
			head: () => host.latestHeadTx(tx, conversationId),
			async queued() {
				const rows = await tx.all<SubmissionRow>(
					`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND status = 'queued' ORDER BY id ASC`,
					conversationId,
				);
				return rows.map(decodeSubmission);
			},
			async append(entry) {
				const [saved] = await host.appendTx(tx, conversationId, [entry], options.now);
				if (!saved) throw new Error("Missing appended submission entry");
				return saved;
			},
			async insert(rec) {
				await tx.run(
					`INSERT INTO ${host.prefix}submissions (id, conversation_id, type, request_id, delivery, draft_json, status, created_at, entry_id, run_id, settlement_json)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					rec.id,
					rec.conversationId,
					rec.type,
					rec.requestId ?? null,
					rec.delivery ?? null,
					draftJson,
					rec.status,
					rec.createdAt,
					rec.entryId ?? null,
					rec.runId ?? null,
					rec.settlement === undefined ? null : JSON.stringify(rec.settlement),
				);
			},
			async update(sub) {
				await tx.run(
					`UPDATE ${host.prefix}submissions SET status = ?, entry_id = ?, run_id = ?, settlement_json = ? WHERE id = ?`,
					sub.status,
					sub.entryId ?? null,
					sub.runId ?? null,
					sub.settlement ? JSON.stringify(sub.settlement) : null,
					sub.id,
				);
			},
			async activate(run) {
				await tx.run(
					`UPDATE ${host.prefix}conversations SET active_run_json = ? WHERE id = ?`,
					JSON.stringify(run),
					conversationId,
				);
			},
		});
	});
}

export async function settleConversationRun(
	host: SubmissionStore,
	conversationId: ConversationId,
	options: SettleRunOptions,
): Promise<SettleRunResult> {
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	return host.write(async (tx) => {
		const conv = await host.requireConvRow(tx, conversationId);
		if (options.idempotencyKey !== undefined) {
			const cached = await tx.get<{ result_json: string }>(
				`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = ? AND idempotency_key = ?`,
				`settle:${conversationId}`,
				options.idempotencyKey,
			);
			if (cached) return parseSettleResult(cached.result_json);
		}
		const originalActive: ActiveRunRecord | undefined =
			conv.active_run_json === null ? undefined : parseActiveRun(conv.active_run_json);
		const ownsRun = originalActive?.runId === options.runId;
		const retained = ownsRun && options.retainActiveRun === true;

		const settled: SettledSubmissionRecord[] = [];
		const appendedEntries: EntryRecord[] = [];
		const applyWrites = async (queued: readonly SubmissionRecord[], stopBefore?: SubmissionId) => {
			for (const submission of queued) {
				if (submission.id === stopBefore) break;
				if (submission.draft.type !== "write") continue;
				if (
					(submission.draft.expectedHead !== undefined || typeof submission.draft.entry.head === "number") &&
					isStaleWrite(submission.draft, await host.latestHeadTx(tx, conversationId))
				) {
					const settlement = { status: "unanswered" as const, reason: "stale" as const };
					await tx.run(
						`UPDATE ${host.prefix}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
						JSON.stringify(settlement),
						submission.id,
					);
					settled.push({ ...submission, status: "unanswered", settlement });
					continue;
				}
				const [entry] = await host.appendTx(tx, conversationId, [submission.draft.entry], options.now);
				if (!entry) throw new Error("Missing appended submission entry");
				const settlement = { status: "done" as const, entryId: entry.id };
				await tx.run(
					`UPDATE ${host.prefix}submissions SET status = 'done', entry_id = ?, settlement_json = ? WHERE id = ?`,
					entry.id,
					JSON.stringify(settlement),
					submission.id,
				);
				settled.push({ ...submission, status: "done", entryId: entry.id, settlement });
				appendedEntries.push(entry);
			}
		};
		const finish = async (result: SettleRunResult) => {
			if (options.idempotencyKey !== undefined) {
				await tx.run(
					`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
					`settle:${conversationId}`,
					options.idempotencyKey,
					JSON.stringify(result),
				);
			}
			return result;
		};

		if (ownsRun && options.settlement.status === "done" && options.continuation !== undefined) {
			const queued = (
				await tx.all<SubmissionRow>(
					`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND status = 'queued' ORDER BY id`,
					conversationId,
				)
			).map(decodeSubmission);
			if (!queued.some(blocksContinuation)) {
				const continuation = buildInputEntry({ type: "input", content: options.continuation }, options.now);
				await applyWrites(queued);
				appendedEntries.push(...(await host.appendTx(tx, conversationId, [continuation], options.now)));
				return finish({ settled, appendedEntries, continued: true });
			}
		}
		const placedRows = await tx.all<SubmissionRow>(
			`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND status = 'placed' AND run_id = ? ORDER BY id ASC`,
			conversationId,
			options.runId,
		);
		const settlementJson = JSON.stringify(options.settlement);
		for (const row of placedRows) {
			await tx.run(
				`UPDATE ${host.prefix}submissions SET status = ?, settlement_json = ? WHERE id = ?`,
				options.settlement.status,
				settlementJson,
				row.id,
			);
			settled.push({
				...decodeSubmission(row),
				status: options.settlement.status,
				settlement: options.settlement,
			});
		}

		if (ownsRun && !retained) {
			await tx.run(`UPDATE ${host.prefix}conversations SET active_run_json = NULL WHERE id = ?`, conversationId);
			await tx.run(
				`DELETE FROM ${host.prefix}progress WHERE conversation_id = ? AND run_id = ?`,
				conversationId,
				options.runId,
			);
		}

		const isAborted = options.settlement.status === "unanswered" && options.settlement.reason === "aborted";
		const shouldWithdrawInputs =
			options.settlement.status === "unanswered" && (isAborted || options.afterFailedRun === "withdraw");
		if (ownsRun && !retained && shouldWithdrawInputs) {
			const reason = isAborted ? ("aborted" as const) : ("failed" as const);
			const withdrawSettlement = { status: "unanswered" as const, reason };
			const queuedInputs = await tx.all<SubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND status = 'queued' AND type = 'input' ORDER BY id ASC`,
				conversationId,
			);
			for (const row of queuedInputs) {
				const decoded = decodeSubmission(row);
				if (isAborted && decoded.draft.type === "input" && decoded.draft.onAbort === "keep") continue;
				await tx.run(
					`UPDATE ${host.prefix}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
					JSON.stringify(withdrawSettlement),
					row.id,
				);
				settled.push({ ...decoded, status: "unanswered", settlement: withdrawSettlement });
			}
		}

		const shouldChainInputs =
			options.settlement.status === "done" || (!isAborted && options.afterFailedRun === "drain");

		let nextRun: SettleRunResult["nextRun"];
		if (ownsRun && !retained) {
			const queuedRows = await tx.all<SubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND status = 'queued' ORDER BY id ASC`,
				conversationId,
			);
			const queued = queuedRows.map(decodeSubmission);
			const batched = options.steeringMode !== undefined || options.followUpMode !== undefined;
			const selected = shouldChainInputs
				? selectQueuedInputs(queued, {
						at: "final",
						steeringMode: options.steeringMode ?? (batched ? "one-at-a-time" : "all"),
						followUpMode: options.followUpMode ?? (batched ? "one-at-a-time" : "all"),
					})
				: [];
			const inputs = batched ? selected : selected.slice(0, 1);
			await applyWrites(queued, batched ? undefined : inputs[0]?.id);
			nextRun = await host.chainInputsTx(tx, conversationId, inputs, options.now, options.runId);
		}

		return finish({
			settled,
			...(retained ? { retainedActiveRun: true } : {}),
			...(appendedEntries.length > 0 ? { appendedEntries } : {}),
			...(nextRun === undefined ? {} : { nextRun }),
		});
	});
}
