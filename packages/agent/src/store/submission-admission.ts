/** Whole records per page, leaving one safe integer for a continuation check. */
export function recordPageSize(limit: number): number {
	return limit > 0 ? Math.min(Math.trunc(limit), Number.MAX_SAFE_INTEGER - 1) : 0;
}

export { parseEntryMessages, parseEntryEdits, parseProgress, parseAppendedEntries } from "./history-validation.ts";
export { readSubmission, parseDrainResult, parseSettleResult } from "./submission-validation.ts";
export { parseActiveRun, parseUsage, copyMetadata } from "./record-validation.ts";
export { validateStorageKey } from "../conversations/record-ids.ts";
import { ConversationBusy, ConversationIdle } from "../errors.ts";
export {
	checkedBody,
	checkedSequence,
	documentKey,
	documentScopeId,
	documentReader,
	matchesDocument,
} from "../documents/document-records.ts";
import type { Usage } from "@tome/ai";
import { copyJson } from "@tome/core/json";
import { ResetEntry, UserEntry } from "../conversations/entries.ts";
import type {
	ActiveRunRecord,
	SettledSubmissionRecord,
	EntryDraft,
	EntryRecord,
	QueueMode,
	SubmissionDraft,
	SubmissionRecord,
} from "../conversations/conversation-records.ts";
import type { ConversationId, EntryId, SubmissionId } from "../conversations/record-ids.ts";

import type { AdmitResult, ConversationStore, SubmissionStateStore } from "./conversation-store.ts";

export function submissionStateStore(store: ConversationStore): SubmissionStateStore {
	return {
		getState: store.getState.bind(store),
		putState: store.putState.bind(store),
		updateState: store.updateState.bind(store),
	};
}

export function cloneJson<T>(value: T): T {
	return copyJson(value, { omitUndefinedProperties: true }) as T;
}

/** Validate application data and detach the entry from its caller before storing it. */
export function materializeEntry(
	conversationId: ConversationId,
	id: EntryId,
	seq: number,
	draft: EntryDraft,
	now: number,
): EntryRecord {
	const { kind, timestamp = now, head, data, model, edits } = draft;
	if (!Number.isFinite(timestamp)) throw new TypeError("Entry timestamp must be finite");
	return {
		id,
		conversationId,
		seq,
		kind,
		timestamp,
		...(head === undefined ? {} : { head: head === "self" ? id : head }),
		...(data === undefined ? {} : { data: copyJson(data) }),
		...(model === undefined ? {} : { model: cloneJson(model) }),
		...(edits === undefined ? {} : { edits: cloneJson(edits) }),
	};
}

/** SQL bindings for the entry columns. An explicit JSON null is distinct from an absent field. */
export function entryBindings(entry: EntryRecord): (string | number | null)[] {
	return [
		entry.id,
		entry.conversationId,
		entry.seq,
		entry.kind,
		entry.timestamp,
		JSON.stringify(entry.data) ?? null,
		JSON.stringify(entry.model) ?? null,
		entry.head ?? null,
		JSON.stringify(entry.edits) ?? null,
	];
}

export function nextChainedRunId(conversationId: ConversationId, submissionId: SubmissionId): string {
	return `run:${conversationId}:sub:${submissionId}`;
}

export function isStaleWrite(
	write: Extract<SubmissionDraft, { readonly type: "write" }>,
	currentHead: Pick<EntryRecord, "id" | "head"> | undefined,
	at: "admission" | "placement" = "placement",
): boolean {
	return (
		(write.expectedHead !== undefined && write.expectedHead !== (currentHead?.id ?? null)) ||
		(at === "placement" &&
			typeof write.entry.head === "number" &&
			currentHead?.head !== undefined &&
			write.entry.head < currentHead.head)
	);
}

export function blocksContinuation(submission: SubmissionRecord): boolean {
	return (
		submission.status === "queued" &&
		(submission.draft.type === "input" ||
			(submission.draft.type === "write" &&
				(submission.draft.entry.head === "self" || submission.draft.entry.kind === ResetEntry.kind)))
	);
}

export function selectQueuedInputs(
	submissions: readonly SubmissionRecord[],
	options: { readonly at: "postTools" | "final"; readonly steeringMode: QueueMode; readonly followUpMode: QueueMode },
): (SubmissionRecord & { readonly draft: Extract<SubmissionDraft, { type: "input" }> })[] {
	let steers = 0;
	let followUps = 0;
	return submissions.filter(
		(
			submission,
		): submission is SubmissionRecord & { readonly draft: Extract<SubmissionDraft, { type: "input" }> } => {
			if (submission.status !== "queued" || submission.draft.type !== "input") return false;
			if (submission.delivery === "steer") return options.steeringMode === "all" || steers++ === 0;
			return options.at === "final" && (options.followUpMode === "all" || followUps++ === 0);
		},
	);
}

export function addUsage(base: Usage | undefined, delta: Usage): Usage {
	const optional: Pick<Usage, "cacheWrite1h" | "reasoning" | "imageOutput"> = {};
	for (const key of ["cacheWrite1h", "reasoning", "imageOutput"] as const) {
		if (base?.[key] !== undefined || delta[key] !== undefined) optional[key] = (base?.[key] ?? 0) + (delta[key] ?? 0);
	}
	if (!base) {
		return {
			input: delta.input,
			output: delta.output,
			cacheRead: delta.cacheRead,
			cacheWrite: delta.cacheWrite,
			totalTokens: delta.totalTokens,
			...optional,
			cost: { ...delta.cost },
		};
	}
	return {
		input: base.input + delta.input,
		output: base.output + delta.output,
		cacheRead: base.cacheRead + delta.cacheRead,
		cacheWrite: base.cacheWrite + delta.cacheWrite,
		totalTokens: base.totalTokens + delta.totalTokens,
		...optional,
		cost: {
			input: base.cost.input + delta.cost.input,
			output: base.cost.output + delta.cost.output,
			cacheRead: base.cost.cacheRead + delta.cost.cacheRead,
			cacheWrite: base.cost.cacheWrite + delta.cost.cacheWrite,
			total: base.cost.total + delta.cost.total,
		},
	};
}

export function validateSubmissionNotify(draft: SubmissionDraft): void {
	const notify = draft.notify;
	if (notify === undefined) return;
	if (typeof notify.runId !== "string" || notify.runId.trim() === "") {
		throw new Error("Submission notify.runId must be a non-empty string");
	}
	if (typeof notify.key !== "string" || notify.key.trim() === "") {
		throw new Error("Submission notify.key must be a non-empty string");
	}
	if (notify.signal !== undefined && (typeof notify.signal !== "string" || notify.signal.trim() === "")) {
		throw new Error("Submission notify.signal must be a non-empty string");
	}
}

export function buildInputEntry(draft: Extract<SubmissionDraft, { type: "input" }>, now: number): EntryDraft {
	if (draft.entry) {
		if (draft.entry.kind.startsWith("tome.")) {
			throw new Error(`Custom input entry kind cannot start with "tome.": ${draft.entry.kind}`);
		}
		const timestamp = draft.entry.timestamp ?? now;
		const model: EntryDraft["model"] =
			draft.entry.model ??
			(draft.content === undefined ? undefined : [{ role: "user", content: cloneJson(draft.content), timestamp }]);
		return { ...draft.entry, timestamp, ...(model === undefined ? {} : { model }) };
	}
	if (draft.content === undefined) {
		throw new Error("Input submission requires either content or entry");
	}
	return {
		kind: UserEntry.kind,
		timestamp: now,
		model: [
			{
				role: "user",
				content: copyJson(draft.content, { omitUndefinedProperties: true }) as typeof draft.content,
				timestamp: now,
			},
		],
	};
}

/** Reconstruct the original admission without starting a second run. */
export function duplicateAdmission(
	submission: SubmissionRecord,
	saved: { entry?: EntryRecord },
	retryType: SubmissionDraft["type"] = submission.type,
): AdmitResult {
	if (submission.type !== retryType)
		throw new TypeError(
			`Request ID belongs to a ${submission.type} submission and cannot be reused for ${retryType}`,
		);
	const { status, runId, settlement } = submission;
	if (status === "placed" && runId !== undefined)
		return { action: "start_run", submission, runId, ...saved, duplicate: true };
	const stale = settlement?.status === "unanswered" && settlement.reason === "stale";
	const action = status === "queued" || status === "placed" ? status : stale ? "stale" : "done";
	return { action, submission, ...saved, duplicate: true };
}

export function submissionFields(
	id: SubmissionId,
	conversationId: ConversationId,
	draft: SubmissionDraft,
	now: number,
) {
	return {
		id,
		conversationId,
		type: draft.type,
		...(draft.requestId === undefined ? {} : { requestId: draft.requestId }),
		...(draft.type === "input" ? { delivery: draft.whenBusy ?? "followUp" } : {}),
		draft,
		createdAt: now,
	};
}

type Admission = {
	conversationId: ConversationId;
	id: SubmissionId;
	draft: SubmissionDraft;
	active: ActiveRunRecord | undefined;
	now: number;
	runIdFactory(): string;
	allocateRunId: "beforeInput" | "afterInput";
	queued(): Promise<SubmissionRecord[]>;
	head(): Promise<EntryRecord | undefined>;
	append(entry: EntryDraft): Promise<EntryRecord>;
	insert(record: SubmissionRecord): Promise<void>;
	update(record: SubmissionRecord): Promise<void>;
	activate(run: ActiveRunRecord): Promise<void>;
};

/** Admit one new request inside the store's transaction after locking the conversation and checking its request ID. */
export async function admitNewSubmission(tx: Admission): Promise<AdmitResult> {
	const { conversationId, draft, id, now, active } = tx;
	const base = submissionFields(id, conversationId, draft, now);
	const queue = async () => {
		const submission: SubmissionRecord = { ...base, status: "queued" };
		await tx.insert(submission);
		return submission;
	};
	if (draft.type === "write") {
		if (draft.expectedHead !== undefined || (!active && typeof draft.entry.head === "number")) {
			if (isStaleWrite(draft, await tx.head(), active ? "admission" : "placement")) {
				const submission: SubmissionRecord = {
					...base,
					status: "unanswered",
					settlement: { status: "unanswered", reason: "stale" },
				};
				await tx.insert(submission);
				return { action: "stale", submission, duplicate: false };
			}
		}
		if (active) return { action: "queued", submission: await queue(), duplicate: false };
		const entry = await tx.append(draft.entry);
		const submission: SubmissionRecord = {
			...base,
			status: "done",
			entryId: entry.id,
			settlement: { status: "done", entryId: entry.id },
		};
		await tx.insert(submission);
		return { action: "done", submission, entry, duplicate: false };
	}
	if (active) {
		if (draft.type === "continue" || draft.whenBusy === "reject") throw new ConversationBusy(conversationId);
		buildInputEntry(draft, now);
		return { action: "queued", submission: await queue(), duplicate: false };
	}
	if (draft.type === "input" && draft.whenIdle === "reject") throw new ConversationIdle(conversationId);

	const continuation = draft.type === "continue" ? tx.runIdFactory() : undefined;
	const pending = await tx.queued();
	const input = draft.type === "input" ? buildInputEntry(draft, now) : undefined;
	const reserved = input && tx.allocateRunId === "beforeInput" ? tx.runIdFactory() : continuation;
	if (input && pending.length === 0) {
		const entry = await tx.append(input);
		const runId = reserved ?? tx.runIdFactory();
		const submission: SubmissionRecord = { ...base, status: "placed", entryId: entry.id, runId };
		await tx.insert(submission);
		await tx.activate({
			runId,
			pendingDispatch: true,
			startedAt: now,
			turn: 0,
			submissions: [id],
			firstEntryId: entry.id,
		});
		return { action: "start_run", submission, runId, entry, duplicate: false };
	}

	const queued = input ? await queue() : undefined;
	const runId = reserved ?? tx.runIdFactory();
	if (queued) pending.push(queued);
	const drainedEntries: EntryRecord[] = [];
	const drainedSettled: SettledSubmissionRecord[] = [];
	let entry: EntryRecord | undefined;
	let placed: SubmissionRecord | undefined;
	for (const sub of pending) {
		const next = sub.draft;
		if (next.type === "input") {
			entry = await tx.append(buildInputEntry(next, now));
			placed = { ...sub, status: "placed", entryId: entry.id, runId };
			await tx.update(placed);
			break;
		}
		if (next.type !== "write") continue;
		let settled: SettledSubmissionRecord;
		const checkHead = next.expectedHead !== undefined || typeof next.entry.head === "number";
		if (checkHead && isStaleWrite(next, await tx.head())) {
			settled = { ...sub, status: "unanswered", settlement: { status: "unanswered", reason: "stale" } };
		} else {
			const written = await tx.append(next.entry);
			drainedEntries.push(written);
			settled = {
				...sub,
				status: "done",
				entryId: written.id,
				runId,
				settlement: { status: "done", entryId: written.id },
			};
		}
		await tx.update(settled);
		drainedSettled.push(settled);
	}
	const submissions = placed ? [placed.id] : [];
	let submission: SubmissionRecord;
	if (queued) {
		submission = placed?.id === id ? placed : queued;
	} else {
		submission = { ...base, status: "placed", runId };
		await tx.insert(submission);
		submissions.push(id);
	}
	const first = drainedEntries[0] ?? entry;
	await tx.activate({
		runId,
		pendingDispatch: true,
		startedAt: now,
		turn: 0,
		submissions,
		...(first ? { firstEntryId: first.id } : {}),
	});
	return {
		action: "start_run",
		submission,
		runId,
		...(entry ? { entry } : {}),
		...(drainedEntries.length ? { drainedEntries } : {}),
		...(drainedSettled.length ? { drainedSettled } : {}),
		duplicate: false,
	};
}
