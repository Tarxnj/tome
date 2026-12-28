import { writeOne } from "./write-one.ts";
import { parseDrainResult } from "../submission-validation.ts";
import { parseActiveRun } from "../record-validation.ts";
import { requireStored } from "../require-stored.ts";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import type { DrainBoundaryOptions, DrainBoundaryResult, SettleRunResult } from "../conversation-store.ts";
import { ResetEntry } from "../../conversations/entries.ts";
import {
	conversationId as parseConversationId,
	type ConversationId,
	type SubmissionId,
} from "../../conversations/record-ids.ts";
import type {
	ActiveRunRecord,
	EntryRecord,
	SettledSubmissionRecord,
	SubmissionRecord,
} from "../../conversations/conversation-records.ts";
import {
	validateStorageKey,
	buildInputEntry,
	isStaleWriteTx,
	nextChainedRunId,
	selectQueuedInputs,
} from "../submission-admission.ts";
import { decodeSubmission, type ConvRow, type SubmissionRow } from "./conversation-schema.ts";
import { appendSubmissionEntry, writeHistory } from "./submissions.ts";
import type { StoreHost } from "./store-host.ts";

export async function getActiveRun(
	host: StoreHost,
	conversationId: ConversationId,
): Promise<ActiveRunRecord | undefined> {
	const row = await host.requireConvRow(host.db, conversationId);
	return row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
}

export async function clearActiveRun(host: StoreHost, conversationId: ConversationId, runId: string): Promise<boolean> {
	return host.write(async (tx) => {
		const row = await host.requireConvRow(tx, conversationId);
		if (row.active_run_json === null) return false;
		const active = parseActiveRun(row.active_run_json);
		if (active.runId !== runId) return false;
		await writeOne(
			tx,
			"conversation",
			`UPDATE ${host.prefix}conversations SET active_run_json = NULL WHERE id = ?`,
			conversationId,
		);
		return true;
	});
}

export async function acknowledgeRunDispatch(
	host: StoreHost,
	conversationId: ConversationId,
	runId: string,
): Promise<boolean> {
	return host.write(async (tx) => {
		const row = await tx.get<ConvRow>(`SELECT * FROM ${host.prefix}conversations WHERE id = ?`, conversationId);
		if (row?.active_run_json === undefined || row.active_run_json === null) return false;
		const active = parseActiveRun(row.active_run_json);
		if (active.runId !== runId) return false;
		if (!active.pendingDispatch) return true;
		const { pendingDispatch: _pending, ...acknowledged } = active;
		await writeOne(
			tx,
			"conversation",
			`UPDATE ${host.prefix}conversations SET active_run_json = ? WHERE id = ?`,
			JSON.stringify(acknowledged),
			conversationId,
		);
		return true;
	});
}

export async function listPendingRunDispatches(
	host: StoreHost,
): Promise<readonly { readonly conversationId: ConversationId; readonly runId: string }[]> {
	const rows = await host.db.all<{ id: number; active_run_json: string }>(
		`SELECT id, active_run_json FROM ${host.prefix}conversations WHERE active_run_json IS NOT NULL ORDER BY id`,
	);
	return rows.flatMap((row) => {
		const active = parseActiveRun(row.active_run_json);
		return active.pendingDispatch ? [{ conversationId: parseConversationId(row.id), runId: active.runId }] : [];
	});
}

export async function getSubmission(host: StoreHost, id: SubmissionId): Promise<SubmissionRecord | undefined> {
	const row = await host.db.get<SubmissionRow>(`SELECT * FROM ${host.prefix}submissions WHERE id = ?`, id);
	return row ? decodeSubmission(row) : undefined;
}

export async function abortSubmission(
	host: StoreHost,
	id: SubmissionId,
	options?: { readonly conversationId?: ConversationId },
): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
	const conversationId = options?.conversationId;
	return host.write(async (tx) => {
		const row = await tx.get<SubmissionRow>(`SELECT * FROM ${host.prefix}submissions WHERE id = ?`, id);
		if (!row || (conversationId !== undefined && row.conversation_id !== conversationId)) {
			return "not_found";
		}
		if (row.status === "done" || row.status === "unanswered") return "settled";
		if (row.status === "placed") return "already_placed";
		const settlement = { status: "unanswered" as const, reason: "aborted" as const };
		await writeOne(
			tx,
			"submission",
			`UPDATE ${host.prefix}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
			JSON.stringify(settlement),
			id,
		);
		return "aborted";
	});
}

export async function drainBoundary(
	host: StoreHost,
	conversationId: ConversationId,
	options: DrainBoundaryOptions,
): Promise<DrainBoundaryResult> {
	options = { ...options };
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	return host.write(async (tx) => {
		const conv = await host.requireConvRow(tx, conversationId);
		if (options.idempotencyKey !== undefined) {
			const cached = await tx.get<{ result_json: string }>(
				`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = ? AND idempotency_key = ?`,
				`boundary:${conversationId}`,
				options.idempotencyKey,
			);
			if (cached) return parseDrainResult(cached.result_json);
		}

		const active: ActiveRunRecord | undefined =
			conv.active_run_json === null ? undefined : parseActiveRun(conv.active_run_json);
		const placed: SubmissionRecord[] = [];
		const entries: EntryRecord[] = [];
		const stale: SettledSubmissionRecord[] = [];
		let reset = false;

		if (active && active.runId === options.runId) {
			const rows = await tx.all<SubmissionRow>(
				`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND status = 'queued' ORDER BY id ASC`,
				conversationId,
			);
			const queued = rows.map(decodeSubmission);
			for (const sub of queued) {
				if (sub.draft.type !== "write") continue;
				if (await isStaleWriteTx(writeHistory(host, tx, conversationId), sub.draft)) {
					const settlement = { status: "unanswered" as const, reason: "stale" as const };
					await writeOne(
						tx,
						"submission",
						`UPDATE ${host.prefix}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
						JSON.stringify(settlement),
						sub.id,
					);
					stale.push({ ...sub, status: "unanswered", settlement });
					continue;
				}
				const entry = await appendSubmissionEntry(host, tx, conversationId, sub.draft.entry, options.now);
				entries.push(entry);
				const settlement = { status: "done" as const, entryId: entry.id };
				await writeOne(
					tx,
					"submission",
					`UPDATE ${host.prefix}submissions SET status = 'done', entry_id = ?, run_id = ?, settlement_json = ? WHERE id = ?`,
					entry.id,
					options.runId,
					JSON.stringify(settlement),
					sub.id,
				);
				placed.push({ ...sub, status: "done", entryId: entry.id, runId: options.runId, settlement });
				if (ResetEntry.is(entry)) {
					reset = true;
					break;
				}
			}

			if (!reset) {
				const chosen = selectQueuedInputs(queued, options);

				const addedSubIds: SubmissionId[] = [];
				for (const sub of chosen) {
					const entryDraft = buildInputEntry(sub.draft, options.now);
					const entry = await appendSubmissionEntry(host, tx, conversationId, entryDraft, options.now);
					entries.push(entry);
					await writeOne(
						tx,
						"submission",
						`UPDATE ${host.prefix}submissions SET status = 'placed', entry_id = ?, run_id = ? WHERE id = ?`,
						entry.id,
						options.runId,
						sub.id,
					);
					placed.push({ ...sub, status: "placed", entryId: entry.id, runId: options.runId });
					addedSubIds.push(sub.id);
				}
				if (addedSubIds.length > 0) {
					const updatedActive: ActiveRunRecord = {
						...active,
						submissions: [...active.submissions, ...addedSubIds],
					};
					await writeOne(
						tx,
						"conversation",
						`UPDATE ${host.prefix}conversations SET active_run_json = ? WHERE id = ?`,
						JSON.stringify(updatedActive),
						conversationId,
					);
				}
			}
		}

		const result: DrainBoundaryResult = { placed, entries, stale, reset };
		if (options.idempotencyKey !== undefined) {
			await writeOne(
				tx,
				"idempotency",
				`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
				`boundary:${conversationId}`,
				options.idempotencyKey,
				JSON.stringify(result),
			);
		}
		return result;
	});
}

export async function chainInputsTx(
	host: StoreHost,
	tx: SqliteExecutor,
	conversationId: ConversationId,
	inputs: ReturnType<typeof selectQueuedInputs>,
	now: number,
	parentRunId: string,
): Promise<SettleRunResult["nextRun"]> {
	const first = inputs[0];
	if (first === undefined) return undefined;
	const runId = nextChainedRunId(conversationId, first.id);
	const entries = await host.appendTx(
		tx,
		conversationId,
		inputs.map((submission) => buildInputEntry(submission.draft, now)),
		now,
	);
	const firstEntry = requireStored(entries[0], "first chained entry");
	for (const [index, submission] of inputs.entries()) {
		await writeOne(
			tx,
			"submission",
			`UPDATE ${host.prefix}submissions SET status = 'placed', entry_id = ?, run_id = ? WHERE id = ?`,
			requireStored(entries[index], "submission entry").id,
			runId,
			submission.id,
		);
	}
	const active: ActiveRunRecord = {
		runId,
		pendingDispatch: { parentRunId },
		startedAt: now,
		turn: 0,
		submissions: inputs.map((submission) => submission.id),
		firstEntryId: firstEntry.id,
	};
	await writeOne(
		tx,
		"conversation",
		`UPDATE ${host.prefix}conversations SET active_run_json = ? WHERE id = ?`,
		JSON.stringify(active),
		conversationId,
	);
	return {
		runId,
		submission: { ...first, status: "placed", entryId: firstEntry.id, runId },
		entry: firstEntry,
		...(entries.length > 1 ? { entries } : {}),
	};
}

export async function withdrawQueuedSubmissions(
	host: StoreHost,
	conversationId: ConversationId,
	reason: "aborted" | "failed",
): Promise<readonly SettledSubmissionRecord[]> {
	return host.write(async (tx) => {
		await host.requireConvRow(tx, conversationId);
		const rows = await tx.all<SubmissionRow>(
			`SELECT * FROM ${host.prefix}submissions WHERE conversation_id = ? AND status = 'queued' AND type = 'input' ORDER BY id ASC`,
			conversationId,
		);
		const settlement = { status: "unanswered" as const, reason };
		const settled: SettledSubmissionRecord[] = [];
		for (const row of rows) {
			await writeOne(
				tx,
				"submission",
				`UPDATE ${host.prefix}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
				JSON.stringify(settlement),
				row.id,
			);
			settled.push({ ...decodeSubmission(row), status: "unanswered", settlement });
		}
		return settled;
	});
}
