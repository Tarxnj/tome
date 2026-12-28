import { writeOne } from "./write-one.ts";
import { requireStored } from "../require-stored.ts";
import { snapshotProgress } from "../history-validation.ts";
import { captureSignalTargets, validateProgressAddress, validateSignalAddress } from "../record-validation.ts";
import type { SignalBufferOutcome } from "../conversation-store.ts";
import { parseJson, copyJson, type JsonValue } from "@tome/spine/json";
import type { ConversationId } from "../../conversations/record-ids.ts";
import type { StreamProgressPayload, StreamProgressRecord } from "../../conversations/conversation-records.ts";
import { decodeProgress, type ProgressRow } from "./conversation-schema.ts";
import type { StoreHost } from "./store-host.ts";

export async function saveSignal(
	host: StoreHost,
	runId: string,
	signal: string,
	key: string,
	payload: JsonValue,
): Promise<"delivered" | "duplicate"> {
	validateSignalAddress(runId, signal, key);
	const encoded = JSON.stringify(copyJson(payload));
	return host.write(async (tx) => {
		const changes = await tx.runCounted(
			`INSERT INTO ${host.prefix}signals (run_id, signal, key, payload_json, consumed) VALUES (?, ?, ?, ?, 0) ON CONFLICT(run_id, signal, key) DO NOTHING`,
			runId,
			signal,
			key,
			encoded,
		);
		if (changes > 0) return "delivered";
		requireStored(
			await tx.get(
				`SELECT 1 FROM ${host.prefix}signals WHERE run_id = ? AND signal = ? AND key = ?`,
				runId,
				signal,
				key,
			),
			"signal",
		);
		return "duplicate";
	});
}

export async function consumeSignal<T extends JsonValue = JsonValue>(
	host: StoreHost,
	runId: string,
	targets: readonly { readonly signal: string; readonly key: string }[],
	options?: { readonly consumerKey?: string },
): Promise<SignalBufferOutcome<T>> {
	const consumerKey = options?.consumerKey;
	const subscriptions = captureSignalTargets(runId, targets, consumerKey);
	if (!subscriptions.length) return undefined;
	return host.write(async (tx) => {
		const match = await tx.get<{ signal: string; key: string; payload_json: string; consumed: number }>(
			`SELECT s.signal, s.key, s.payload_json, s.consumed
			 FROM json_each(?) AS target CROSS JOIN ${host.prefix}signals s
			 WHERE s.run_id = ? AND s.signal = json_extract(target.value, '$.signal')
			 AND s.key = json_extract(target.value, '$.key') AND (s.consumed = 0 OR s.consumed_by = ?)
			 ORDER BY s.consumed DESC, target.key LIMIT 1`,
			JSON.stringify(subscriptions),
			runId,
			consumerKey ?? null,
		);
		if (!match) return undefined;
		const { signal, key } = match;
		if (!match.consumed) {
			await writeOne(
				tx,
				"signal",
				`UPDATE ${host.prefix}signals SET consumed = 1, consumed_by = ? WHERE run_id = ? AND signal = ? AND key = ?`,
				consumerKey ?? null,
				runId,
				signal,
				key,
			);
		}
		return { kind: "signal", signal, key, value: parseJson(match.payload_json) as T };
	});
}

export async function putProgress(
	host: StoreHost,
	conversationId: ConversationId,
	runId: string,
	key: string,
	payload: StreamProgressPayload,
	options?: { readonly now?: number },
): Promise<void> {
	const record = snapshotProgress(conversationId, runId, key, payload, options?.now);
	await host.write(async (tx) => {
		await writeOne(
			tx,
			"progress",
			`INSERT INTO ${host.prefix}progress (conversation_id, run_id, progress_key, payload_json, updated_at)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(conversation_id, run_id, progress_key)
				 DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
			conversationId,
			runId,
			key,
			JSON.stringify(record.payload),
			record.updatedAt,
		);
	});
}

export async function getProgress(
	host: StoreHost,
	conversationId: ConversationId,
	runId: string,
	key: string,
): Promise<StreamProgressRecord | undefined> {
	validateProgressAddress(runId, key);
	const row = await host.db.get<ProgressRow>(
		`SELECT conversation_id, run_id, progress_key, payload_json, updated_at
			 FROM ${host.prefix}progress
			 WHERE conversation_id = ? AND run_id = ? AND progress_key = ?`,
		conversationId,
		runId,
		key,
	);
	return row ? decodeProgress(row) : undefined;
}

export async function listProgress(
	host: StoreHost,
	conversationId: ConversationId,
	{ runId }: { readonly runId?: string } = {},
): Promise<readonly StreamProgressRecord[]> {
	if (runId !== undefined) validateProgressAddress(runId);
	const rows = await host.db.all<ProgressRow>(
		`SELECT conversation_id, run_id, progress_key, payload_json, updated_at
		 FROM ${host.prefix}progress WHERE conversation_id = ?${runId === undefined ? "" : " AND run_id = ?"}
		 ORDER BY updated_at, progress_key, run_id`,
		conversationId,
		...(runId === undefined ? [] : [runId]),
	);
	return rows.map(decodeProgress);
}

export async function deleteProgress(
	host: StoreHost,
	conversationId: ConversationId,
	runId: string,
	key?: string,
): Promise<void> {
	validateProgressAddress(runId, key);
	await host.write(async (tx) => {
		await tx.run(
			`DELETE FROM ${host.prefix}progress WHERE conversation_id = ? AND run_id = ?${key === undefined ? "" : " AND progress_key = ?"}`,
			conversationId,
			runId,
			...(key === undefined ? [] : [key]),
		);
	});
}
