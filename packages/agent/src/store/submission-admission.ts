export {
	captureDocumentSelection,
	compareDocumentValues,
	documentFilter,
	documentOrdering,
	documentScalarRank,
} from "../documents/document-selection.ts";
export { cloneJson } from "@tome/kit/json";
export { readForkDocuments } from "../documents/fork-documents.ts";
export { readForkHistory, type ForkLink, type HistorySegment } from "./fork-history.ts";
export { readRecordCursor, recordPage, recordPageSize } from "./record-page.ts";
export {
	parseEntryMessages,
	parseEntryEdits,
	parseProgress,
	snapshotProgress,
	parseAppendedEntries,
} from "./history-validation.ts";
export { readSubmission, parseDrainResult, parseSettleResult } from "./submission-validation.ts";
export {
	parseActiveRun,
	parseUsage,
	copyMetadata,
	readForkPolicy,
	captureStateOptions,
	validateSignalAddress,
	captureSignalTargets,
	validateProgressAddress,
} from "./record-validation.ts";
export { validateStorageKey };
import { ConversationBusy, ConversationIdle } from "../errors.ts";
export {
	captureDocumentPage,
	checkedBody,
	checkedSequence,
	documentKey,
	documentScopeId,
	documentReader,
	matchesDocument,
} from "../documents/document-records.ts";
import type { Usage } from "@tome/ai";
import { checkSubmissionDraft } from "./submission-validation.ts";
import { captureAppendOptions, checkedUsage } from "./record-validation.ts";
import { cloneJson, copyJson } from "@tome/kit/json";
import { ResetEntry, UserEntry } from "../conversations/entries.ts";
import type {
	ActiveRunRecord,
	ContextEdit,
	SettledSubmissionRecord,
	EntryDraft,
	EntryRecord,
	QueueMode,
	SubmissionDraft,
	WriteSubmissionDraft,
	SubmissionRecord,
} from "../conversations/conversation-records.ts";
import {
	type ConversationId,
	type EntryId,
	type SubmissionId,
	validateStorageKey,
} from "../conversations/record-ids.ts";

import type {
	AdmitResult,
	SettleRunOptions,
	ConversationStore,
	SubmissionStateStore,
	AppendEntriesOptions,
} from "./conversation-store.ts";

export function submissionStateStore(store: ConversationStore): SubmissionStateStore {
	return {
		getState: store.getState.bind(store),
		putState: store.putState.bind(store),
		updateState: store.updateState.bind(store),
	};
}

function copyEntryContent({ data, model, edits }: EntryDraft) {
	return {
		...(data === undefined ? {} : { data: copyJson(data) }),
		...(model === undefined ? {} : { model: cloneJson(model) }),
		...(edits === undefined ? {} : { edits: cloneJson(edits) }),
	};
}

/** Capture the draft data, retry key and memo callback before waiting for a writer. */
export function snapshotAppend(
	drafts: readonly EntryDraft[],
	options?: AppendEntriesOptions,
): { drafts: EntryDraft[]; options: AppendEntriesOptions | undefined } {
	const saved = drafts.map((draft) => {
		const fields = { ...draft };
		return { ...fields, ...copyEntryContent(fields) };
	});
	return { drafts: saved, options: captureAppendOptions(options) };
}

/** Epoch milliseconds must round-trip through all conversation stores. */
export function recordTimestamp(value: number): number {
	if (!Number.isSafeInteger(value)) throw new TypeError("Record timestamp must be a safe integer");
	return value;
}

/** Validate application data and detach the entry from its caller before storing it. */
export function materializeEntry(
	conversationId: ConversationId,
	id: EntryId,
	seq: number,
	draft: EntryDraft,
	now: number,
): EntryRecord {
	const { kind, timestamp = now, head } = draft;
	validateStorageKey(kind, "Entry kind");
	recordTimestamp(timestamp);
	return {
		id,
		conversationId,
		seq,
		kind,
		timestamp,
		...(head === undefined ? {} : { head: head === "self" ? id : head }),
		...copyEntryContent(draft),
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

/** The previous marker contributes first, even if its ID follows the retained messages. */
export function isStaleHead(
	expectedHead: EntryId | null | undefined,
	currentHead: Pick<EntryRecord, "id" | "head"> | undefined,
	firstKept: EntryDraft["head"],
	edits?: readonly ContextEdit[],
): boolean {
	return (
		(expectedHead !== undefined && expectedHead !== (currentHead?.id ?? null)) ||
		(edits !== undefined &&
			typeof firstKept === "number" &&
			edits.some(
				({ target }) => target === currentHead?.id || (target >= (currentHead?.head ?? 0) && target < firstKept),
			))
	);
}

export function isStaleWrite(
	write: WriteSubmissionDraft,
	currentHead: Pick<EntryRecord, "id" | "head"> | undefined,
	at: "admission" | "placement" = "placement",
	edits?: readonly ContextEdit[],
): boolean {
	return (
		isStaleHead(write.expectedHead, currentHead, write.entry.head, edits) ||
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

/** Decide which requests to withdraw or dispatch in the same transaction that closes the run. */
export function planQueuedInputs(
	queued: readonly SubmissionRecord[],
	{ settlement, afterFailedRun, steeringMode, followUpMode }: SettleRunOptions,
): {
	readonly inputs: ReturnType<typeof selectQueuedInputs>;
	readonly withdrawn: SettledSubmissionRecord[];
	readonly stopBefore: SubmissionId | undefined;
} {
	const policy =
		settlement.status === "done" || settlement.reason === "reset"
			? "drain"
			: settlement.reason === "aborted"
				? "abort"
				: afterFailedRun;
	const withdrawn: SettledSubmissionRecord[] = [];
	if (policy !== "drain") {
		if (policy !== "keep") {
			const reason = policy === "abort" ? "aborted" : "failed";
			for (const sub of queued) {
				if (sub.status !== "queued" || sub.draft.type !== "input") continue;
				if (reason === "aborted" && sub.draft.onAbort === "keep") continue;
				withdrawn.push({ ...sub, status: "unanswered", settlement: { status: "unanswered", reason } });
			}
		}
		return { inputs: [], withdrawn, stopBefore: undefined };
	}
	const batched = steeringMode !== undefined || followUpMode !== undefined;
	const selected = selectQueuedInputs(queued, {
		at: "final",
		steeringMode: steeringMode ?? "one-at-a-time",
		followUpMode: followUpMode ?? "one-at-a-time",
	});
	return {
		inputs: batched ? selected : selected.slice(0, 1),
		withdrawn,
		stopBefore: batched ? undefined : selected[0]?.id,
	};
}

export function addUsage(base: Usage | undefined, delta: Usage): Usage {
	checkedUsage(delta);
	if (base !== undefined) checkedUsage(base);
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
	return checkedUsage({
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
	});
}

function validateInputKind(entry: EntryDraft): void {
	if (entry.kind.startsWith("tome.")) {
		throw new TypeError(`Custom input entry kind cannot start with "tome.": ${entry.kind}`);
	}
}

/** Check a request against the persisted draft schema before reserving a key or running a state update. */
export function validateSubmissionDraft(draft: SubmissionDraft, now?: number): void {
	checkSubmissionDraft(draft);
	if (now !== undefined) recordTimestamp(now);
	if (draft.type !== "continue" && draft.entry) {
		validateStorageKey(draft.entry.kind, "Entry kind");
		if (draft.entry.timestamp !== undefined) recordTimestamp(draft.entry.timestamp);
		if (draft.type === "input") validateInputKind(draft.entry);
	}
	if (draft.requestId !== undefined) validateStorageKey(draft.requestId, "Submission request ID");
	validateSubmissionNotify(draft);
}

export function validateSubmissionNotify(draft: SubmissionDraft): void {
	const notify = draft.notify;
	if (notify === undefined) return;
	for (const field of ["runId", "key", "signal"] as const) {
		const value = notify[field];
		if (field === "signal" && value === undefined) continue;
		if (typeof value !== "string" || value.trim() === "") {
			throw new TypeError(`Submission notify.${field} must be a non-empty string`);
		}
		validateStorageKey(value, `Submission notify.${field}`);
	}
}

export function buildInputEntry(draft: Extract<SubmissionDraft, { type: "input" }>, now: number): EntryDraft {
	if (draft.entry) {
		validateInputKind(draft.entry);
		const timestamp = draft.entry.timestamp ?? now;
		const model: EntryDraft["model"] =
			draft.entry.model ??
			(draft.content === undefined ? undefined : [{ role: "user", content: cloneJson(draft.content), timestamp }]);
		return { ...draft.entry, timestamp, ...(model === undefined ? {} : { model }) };
	}
	if (draft.content === undefined) {
		throw new TypeError("Input submission requires either content or entry");
	}
	return {
		kind: UserEntry.kind,
		timestamp: now,
		model: [
			{
				role: "user",
				content: cloneJson(draft.content),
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
	editsAfter?(tail: EntryId): Promise<readonly ContextEdit[]>;
	append(entry: EntryDraft): Promise<EntryRecord>;
	insert(record: SubmissionRecord): Promise<void>;
	update(record: SubmissionRecord): Promise<void>;
	activate(run: ActiveRunRecord): Promise<void>;
};

/** Read the current marker and any later edits in the transaction that places a write. */
export async function isStaleWriteTx(
	tx: Pick<Admission, "head" | "editsAfter">,
	write: WriteSubmissionDraft,
	at: "admission" | "placement" = "placement",
): Promise<boolean> {
	if (write.expectedHead === undefined && (at === "admission" || typeof write.entry.head !== "number")) return false;
	const current = await tx.head();
	if (write.summaryTail === undefined) return isStaleWrite(write, current, at);
	if (!tx.editsAfter) throw new Error("Store cannot check edits during compaction");
	return isStaleWrite(write, current, at, await tx.editsAfter(write.summaryTail));
}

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
		if (await isStaleWriteTx(tx, draft, active ? "admission" : "placement")) {
			const submission: SubmissionRecord = {
				...base,
				status: "unanswered",
				settlement: { status: "unanswered", reason: "stale" },
			};
			await tx.insert(submission);
			return { action: "stale", submission, duplicate: false };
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
		if (await isStaleWriteTx(tx, next)) {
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
