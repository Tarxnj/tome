import { requireStored } from "./require-stored.ts";
import type {
	AdmitResult,
	DrainBoundaryOptions,
	DrainBoundaryResult,
	SettleRunOptions,
	SettleRunResult,
} from "./conversation-store.ts";
import { ResetEntry } from "../conversations/entries.ts";
import { ConversationBusy, ConversationIdle } from "../errors.ts";
import {
	submissionId as parseSubmissionId,
	type ConversationId,
	type EntryId,
	type SubmissionId,
} from "../conversations/record-ids.ts";
import type {
	ActiveRunRecord,
	ContextEdit,
	EntryRecord,
	SettledSubmissionRecord,
	SubmissionDraft,
	WriteSubmissionDraft,
	SubmissionRecord,
} from "../conversations/conversation-records.ts";
import {
	duplicateAdmission,
	submissionFields,
	validateStorageKey,
	blocksContinuation,
	buildInputEntry,
	cloneJson,
	isStaleWrite,
	nextChainedRunId,
	planQueuedInputs,
	selectQueuedInputs,
	validateSubmissionDraft,
} from "./submission-admission.ts";
import type { MemoryRecords } from "./memory-records.ts";

export async function getActiveRun(
	host: MemoryRecords,
	conversationId: ConversationId,
): Promise<ActiveRunRecord | undefined> {
	host.checkActive();
	host.requireConversation(conversationId);
	const active = host.activeRuns.get(conversationId);
	return active ? cloneJson(active) : undefined;
}

export async function clearActiveRun(
	host: MemoryRecords,
	conversationId: ConversationId,
	runId: string,
): Promise<boolean> {
	host.checkActive();
	if (host.mustWait()) return host.serialize(() => clearActiveRun(host, conversationId, runId));
	host.requireConversation(conversationId);
	const active = host.activeRuns.get(conversationId);
	if (!active || active.runId !== runId) return false;
	host.activeRuns.delete(conversationId);
	host.changed();
	return true;
}

export async function acknowledgeRunDispatch(
	host: MemoryRecords,
	conversationId: ConversationId,
	runId: string,
): Promise<boolean> {
	host.checkActive();
	if (host.mustWait()) return host.serialize(() => acknowledgeRunDispatch(host, conversationId, runId));
	const active = host.activeRuns.get(conversationId);
	if (active?.runId !== runId) return false;
	if (!active.pendingDispatch) return true;
	const { pendingDispatch: _pending, ...acknowledged } = active;
	host.activeRuns.set(conversationId, acknowledged);
	host.changed();
	return true;
}

export async function listPendingRunDispatches(
	host: MemoryRecords,
): Promise<readonly { readonly conversationId: ConversationId; readonly runId: string }[]> {
	host.checkActive();
	return [...host.activeRuns]
		.filter(([, active]) => active.pendingDispatch)
		.map(([conversationId, active]) => ({ conversationId, runId: active.runId }));
}

export function editsAfter(host: MemoryRecords, conversationId: ConversationId, tail: EntryId | undefined) {
	if (tail === undefined) return;
	const edits: ContextEdit[] = [];
	host.visitHistory(conversationId, tail + 1, Infinity, (rows, start, end) => {
		for (let i = start; i < end; i++) {
			for (const edit of rows[i]?.edits ?? []) edits.push(edit);
		}
		return false;
	});
	return edits;
}

function staleWrite(host: MemoryRecords, id: ConversationId, write: WriteSubmissionDraft, busy = false) {
	if (write.expectedHead === undefined && (busy || typeof write.entry.head !== "number")) return false;
	const edits = editsAfter(host, id, write.summaryTail);
	return isStaleWrite(write, host.latestHeadMarker(id), busy ? "admission" : "placement", edits);
}

function applyQueuedWrite(host: MemoryRecords, sub: SubmissionRecord, now: number, runId?: string) {
	const { draft, conversationId } = sub;
	if (draft.type !== "write") return;
	if (staleWrite(host, conversationId, draft)) {
		const settled: SettledSubmissionRecord = {
			...sub,
			status: "unanswered",
			settlement: { status: "unanswered", reason: "stale" },
		};
		host.storeSubmission(sub.id, settled);
		return { settled, entry: undefined };
	}
	const entry = host.appendOne(conversationId, draft.entry, now);
	const settled: SettledSubmissionRecord = {
		...sub,
		status: "done",
		entryId: entry.id,
		...(runId === undefined ? {} : { runId }),
		settlement: { status: "done", entryId: entry.id },
	};
	host.storeSubmission(sub.id, settled);
	return { settled, entry };
}

function drainForStart(host: MemoryRecords, conversationId: ConversationId, runId: string, now: number) {
	const drainedEntries: EntryRecord[] = [];
	const drainedSettled: SettledSubmissionRecord[] = [];
	let input: SubmissionRecord | undefined;
	let entry: EntryRecord | undefined;
	for (const id of host.submissionsByConv.get(conversationId) ?? []) {
		const sub = host.requireSubmission(id);
		if (sub.status !== "queued") continue;
		if (sub.draft.type === "input") {
			entry = host.appendOne(conversationId, buildInputEntry(sub.draft, now), now);
			input = { ...sub, status: "placed", entryId: entry.id, runId };
			host.storeSubmission(id, input);
			break;
		}
		const write = applyQueuedWrite(host, sub, now, runId);
		if (!write) continue;
		drainedSettled.push(write.settled);
		if (write.entry) drainedEntries.push(write.entry);
	}
	const first = drainedEntries[0] ?? entry;
	return {
		input,
		firstEntry: first ? { firstEntryId: first.id } : {},
		events: {
			...(entry ? { entry } : {}),
			...(drainedEntries.length ? { drainedEntries } : {}),
			...(drainedSettled.length ? { drainedSettled } : {}),
		},
	};
}

export async function admitSubmission(
	host: MemoryRecords,
	conversationId: ConversationId,
	draft: SubmissionDraft,
	options: { readonly now: number; readonly runIdFactory: () => string },
): Promise<AdmitResult> {
	host.checkActive();
	if (host.mustWait()) {
		const saved = cloneJson(draft),
			request = { ...options };
		return host.serialize(() => admitSubmission(host, conversationId, saved, request));
	}
	host.requireConversation(conversationId);
	draft = cloneJson(draft);
	validateSubmissionDraft(draft, options.now);
	if (draft.requestId !== undefined) {
		const existingId = host.submissionByRequest.get(`${conversationId}:${draft.requestId}`);
		if (existingId !== undefined) {
			const sub = host.requireSubmission(existingId);
			const entry = sub.entryId === undefined ? undefined : host.entries[sub.entryId - 1];
			return cloneJson(duplicateAdmission(sub, entry ? { entry } : {}, draft.type));
		}
	}

	const active = host.activeRuns.get(conversationId);
	const id = parseSubmissionId(host.nextSubmissionId);
	const base = submissionFields(id, conversationId, draft, options.now);
	const register = (
		fields: Pick<SubmissionRecord, "status" | "entryId" | "runId" | "settlement">,
	): SubmissionRecord => {
		const record = { ...base, ...fields };
		host.storeSubmission(id, record);
		host.nextSubmissionId++;
		requireStored(host.submissionsByConv.get(conversationId), "submission index").push(id);
		if (draft.requestId !== undefined) host.submissionByRequest.set(`${conversationId}:${draft.requestId}`, id);
		return record;
	};

	if (draft.type === "write") {
		if (staleWrite(host, conversationId, draft, active !== undefined)) {
			const stale = register({
				status: "unanswered",
				settlement: { status: "unanswered", reason: "stale" },
			});
			return { action: "stale", submission: stale, duplicate: false };
		}
		if (!active) {
			const entry = host.appendOne(conversationId, draft.entry, options.now);
			const done = register({
				status: "done",
				entryId: entry.id,
				settlement: { status: "done", entryId: entry.id },
			});
			return { action: "done", submission: done, entry, duplicate: false };
		}
		const queued = register({
			status: "queued",
		});
		return { action: "queued", submission: queued, duplicate: false };
	}

	if (draft.type === "continue") {
		if (active) throw new ConversationBusy(conversationId);
		const runId = options.runIdFactory();
		const start = drainForStart(host, conversationId, runId, options.now);
		const placed = register({
			status: "placed",
			runId,
		});
		host.activeRuns.set(conversationId, {
			runId,
			pendingDispatch: true,
			startedAt: options.now,
			turn: 0,
			submissions: start.input ? [start.input.id, id] : [id],
			...start.firstEntry,
		});
		return { action: "start_run", submission: placed, runId, ...start.events, duplicate: false };
	}

	const delivery = draft.whenBusy ?? "followUp";
	if (active) {
		if (delivery === "reject") throw new ConversationBusy(conversationId);
		buildInputEntry(draft, options.now);
		const queued = register({
			status: "queued",
		});
		return { action: "queued", submission: queued, duplicate: false };
	}

	if (draft.whenIdle === "reject") throw new ConversationIdle(conversationId);
	if (host.submissionsByConv.get(conversationId)?.some((sid) => host.submissions.get(sid)?.status === "queued")) {
		buildInputEntry(draft, options.now);
		const runId = options.runIdFactory();
		const queuedNew = register({
			status: "queued",
		});
		const start = drainForStart(host, conversationId, runId, options.now);
		const placed = requireStored(start.input, "queued input");
		host.activeRuns.set(conversationId, {
			runId,
			pendingDispatch: true,
			startedAt: options.now,
			turn: 0,
			submissions: [placed.id],
			...start.firstEntry,
		});
		return {
			action: "start_run",
			submission: placed.id === queuedNew.id ? placed : queuedNew,
			runId,
			...start.events,
			duplicate: false,
		};
	}

	const entryDraft = buildInputEntry(draft, options.now);
	const runId = options.runIdFactory();
	const entry = host.appendOne(conversationId, entryDraft, options.now);
	const placed = register({
		status: "placed",
		entryId: entry.id,
		runId,
	});
	host.activeRuns.set(conversationId, {
		runId,
		pendingDispatch: true,
		startedAt: options.now,
		turn: 0,
		submissions: [id],
		firstEntryId: entry.id,
	});
	return { action: "start_run", submission: placed, runId, entry, duplicate: false };
}

export async function getSubmission(host: MemoryRecords, id: SubmissionId): Promise<SubmissionRecord | undefined> {
	host.checkActive();
	const sub = host.submissions.get(id);
	return sub ? cloneJson(sub) : undefined;
}

export async function abortSubmission(
	host: MemoryRecords,
	id: SubmissionId,
	options?: { readonly conversationId?: ConversationId },
): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
	host.checkActive();
	if (host.mustWait()) {
		const request = { ...options };
		return host.serialize(() => abortSubmission(host, id, request));
	}
	const sub = host.submissions.get(id);
	if (!sub || (options?.conversationId !== undefined && sub.conversationId !== options.conversationId)) {
		return "not_found";
	}
	if (sub.status === "done" || sub.status === "unanswered") return "settled";
	if (sub.status === "placed") return "already_placed";
	host.storeSubmission(id, {
		...sub,
		status: "unanswered",
		settlement: { status: "unanswered", reason: "aborted" },
	});
	return "aborted";
}

export async function drainBoundary(
	host: MemoryRecords,
	conversationId: ConversationId,
	options: DrainBoundaryOptions,
): Promise<DrainBoundaryResult> {
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	host.checkActive();
	if (host.mustWait()) {
		const request = { ...options };
		return host.serialize(() => drainBoundary(host, conversationId, request));
	}
	host.requireConversation(conversationId);
	if (options.idempotencyKey !== undefined) {
		const cached = host.boundaryIdempotency.get(`${conversationId}:${options.idempotencyKey}`);
		if (cached) return cloneJson(cached);
	}

	const active = host.activeRuns.get(conversationId);
	const placed: SubmissionRecord[] = [];
	const entries: EntryRecord[] = [];
	const stale: SettledSubmissionRecord[] = [];
	let reset = false;

	if (!active || active.runId !== options.runId) {
		const empty: DrainBoundaryResult = { placed, entries, stale, reset };
		if (options.idempotencyKey !== undefined) {
			host.boundaryIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(empty));
		}
		return empty;
	}

	const subIds = host.submissionsByConv.get(conversationId) ?? [];
	const queued = subIds.map((sid) => host.requireSubmission(sid)).filter((s) => s.status === "queued");

	for (const sub of queued) {
		const write = applyQueuedWrite(host, sub, options.now, options.runId);
		if (!write) continue;
		if (!write.entry) {
			stale.push(write.settled);
			continue;
		}
		entries.push(write.entry);
		placed.push(write.settled);
		if (ResetEntry.is(write.entry)) {
			reset = true;
			break;
		}
	}

	if (!reset) {
		const chosen = selectQueuedInputs(queued, options);

		const addedSubIds: SubmissionId[] = [];
		for (const sub of chosen) {
			const entryDraft = buildInputEntry(sub.draft, options.now);
			const entry = host.appendOne(conversationId, entryDraft, options.now);
			entries.push(entry);
			const updated: SubmissionRecord = {
				...sub,
				status: "placed",
				entryId: entry.id,
				runId: options.runId,
			};
			host.storeSubmission(sub.id, updated);
			placed.push(updated);
			addedSubIds.push(sub.id);
		}
		if (addedSubIds.length > 0) {
			host.activeRuns.set(conversationId, {
				...active,
				submissions: [...active.submissions, ...addedSubIds],
			});
		}
	}

	const result: DrainBoundaryResult = { placed, entries, stale, reset };
	if (options.idempotencyKey !== undefined) {
		host.boundaryIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(result));
	}
	return result;
}

function chainInputs(
	host: MemoryRecords,
	conversationId: ConversationId,
	inputs: ReturnType<typeof selectQueuedInputs>,
	now: number,
	parentRunId: string,
): SettleRunResult["nextRun"] {
	const first = inputs[0];
	if (first === undefined) return undefined;
	const runId = nextChainedRunId(conversationId, first.id);
	const entries = host.appendRaw(
		conversationId,
		inputs.map((submission) => buildInputEntry(submission.draft, now)),
		now,
	);
	const firstEntry = requireStored(entries[0], "first chained entry");
	const placed = inputs.map((submission, index): SubmissionRecord => {
		const record: SubmissionRecord = {
			...submission,
			status: "placed",
			entryId: requireStored(entries[index], "submission entry").id,
			runId,
		};
		host.storeSubmission(submission.id, record);
		return record;
	});
	host.activeRuns.set(conversationId, {
		runId,
		pendingDispatch: { parentRunId },
		startedAt: now,
		turn: 0,
		submissions: inputs.map((submission) => submission.id),
		firstEntryId: firstEntry.id,
	});
	return {
		runId,
		submission: requireStored(placed[0], "placed submission"),
		entry: firstEntry,
		...(entries.length > 1 ? { entries } : {}),
	};
}

export async function settleRun(
	host: MemoryRecords,
	conversationId: ConversationId,
	options: SettleRunOptions,
): Promise<SettleRunResult> {
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	host.checkActive();
	if (host.mustWait()) {
		const request = cloneJson(options);
		return host.serialize(() => settleRun(host, conversationId, request));
	}
	host.requireConversation(conversationId);
	if (options.idempotencyKey !== undefined) {
		const cached = host.settleIdempotency.get(`${conversationId}:${options.idempotencyKey}`);
		if (cached) return cloneJson(cached);
	}
	options = cloneJson(options);
	const active = host.activeRuns.get(conversationId);
	const ownsRun = active?.runId === options.runId;

	const settled: SettledSubmissionRecord[] = [];
	const subIds = host.submissionsByConv.get(conversationId) ?? [];
	if (ownsRun && options.settlement.status === "done" && options.continuation !== undefined) {
		const queued = subIds
			.map((id) => host.requireSubmission(id))
			.filter((submission) => submission.status === "queued");
		if (!queued.some(blocksContinuation)) {
			const continuation = buildInputEntry({ type: "input", content: options.continuation }, options.now);
			const entries: EntryRecord[] = [];
			for (const submission of queued) {
				const write = applyQueuedWrite(host, submission, options.now);
				if (!write) continue;
				settled.push(write.settled);
				if (write.entry) entries.push(write.entry);
			}
			entries.push(host.appendOne(conversationId, continuation, options.now));
			const result: SettleRunResult = { settled, appendedEntries: entries, continued: true };
			if (options.idempotencyKey !== undefined)
				host.settleIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(result));
			return result;
		}
	}
	for (const sid of subIds) {
		const sub = host.requireSubmission(sid);
		if (sub.status === "placed" && sub.runId === options.runId) {
			const done: SettledSubmissionRecord = {
				...sub,
				status: options.settlement.status,
				settlement: options.settlement,
			};
			host.storeSubmission(sid, done);
			settled.push(done);
		}
	}

	const retained = ownsRun && options.retainActiveRun === true;
	if (ownsRun && !retained) {
		host.activeRuns.delete(conversationId);
		for (const [compound, record] of host.progress) {
			if (record.conversationId === conversationId && record.runId === options.runId) {
				host.progress.delete(compound);
			}
		}
		host.changed();
	}

	let nextRun: SettleRunResult["nextRun"];
	const appendedEntries: EntryRecord[] = [];
	if (ownsRun && !retained) {
		const queued = subIds
			.map((id) => host.requireSubmission(id))
			.filter((submission) => submission.status === "queued");
		const { inputs, withdrawn, stopBefore } = planQueuedInputs(queued, options);
		for (const sub of withdrawn) {
			host.storeSubmission(sub.id, sub);
			settled.push(sub);
		}
		for (const sub of queued) {
			if (sub.id === stopBefore) break;
			const write = applyQueuedWrite(host, sub, options.now);
			if (!write) continue;
			settled.push(write.settled);
			if (write.entry) appendedEntries.push(write.entry);
		}
		nextRun = chainInputs(host, conversationId, inputs, options.now, options.runId);
	}

	const result: SettleRunResult = {
		settled,
		...(retained ? { retainedActiveRun: true } : {}),
		...(appendedEntries.length > 0 ? { appendedEntries } : {}),
		...(nextRun === undefined ? {} : { nextRun }),
	};
	if (options.idempotencyKey !== undefined) {
		host.settleIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(result));
	}
	return result;
}

export async function withdrawQueuedSubmissions(
	host: MemoryRecords,
	conversationId: ConversationId,
	reason: "aborted" | "failed",
): Promise<readonly SettledSubmissionRecord[]> {
	host.checkActive();
	if (host.mustWait()) return host.serialize(() => withdrawQueuedSubmissions(host, conversationId, reason));
	host.requireConversation(conversationId);
	const withdrawn: SettledSubmissionRecord[] = [];
	for (const sid of host.submissionsByConv.get(conversationId) ?? []) {
		const sub = host.requireSubmission(sid);
		if (sub.status === "queued" && sub.type === "input") {
			const done: SettledSubmissionRecord = {
				...sub,
				status: "unanswered",
				settlement: { status: "unanswered", reason },
			};
			host.storeSubmission(sid, done);
			withdrawn.push(done);
		}
	}
	return withdrawn;
}
