import { requireStored } from "./require-stored.ts";
import type { Usage } from "@tome/ai";
import type { DrainBoundaryResult, SettleRunResult } from "./conversation-store.ts";
import type { JsonValue } from "@tome/spine/json";
import { ConversationNotFound } from "../errors.ts";
import {
	entryId as parseEntryId,
	type ConversationId,
	type EntryId,
	type SubmissionId,
} from "../conversations/record-ids.ts";
import type {
	ActiveRunRecord,
	ConversationRecord,
	EntryDraft,
	EntryRecord,
	ForkStatePolicy,
	StreamProgressRecord,
	SubmissionRecord,
} from "../conversations/conversation-records.ts";
import { cloneJson, materializeEntry } from "./submission-admission.ts";

export type StateVersion = {
	readonly seq: number;
	readonly value: JsonValue;
	readonly forkPolicy: ForkStatePolicy;
};
type SignalEntry = {
	readonly payload: JsonValue;
	consumed: boolean;
	consumedBy?: string;
};
export function copyEntry(entry: EntryRecord): EntryRecord {
	const result = { ...entry };
	for (const key of Object.keys(result)) {
		const value = Reflect.get(result, key);
		if (typeof value === "object" && value !== null) Reflect.set(result, key, cloneJson(value));
	}
	return result;
}
function entryOffset(rows: readonly EntryRecord[], id: number): number {
	let low = 0,
		high = rows.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		if (requireStored(rows[mid], "entry").id < id) low = mid + 1;
		else high = mid;
	}
	return low;
}
// Each transaction owns a separate set of records. Keep the mutable collections
// together so draft replacement cannot leave a reader pointing at the old array.
export class MemoryRecords {
	readonly changed: () => void;
	readonly checkActive: () => void;
	readonly mustWait: () => boolean;
	readonly serialize: <T>(operation: () => Promise<T>) => Promise<T>;

	constructor(access: Pick<MemoryRecords, "changed" | "checkActive" | "mustWait" | "serialize">) {
		this.changed = access.changed;
		this.checkActive = access.checkActive;
		this.mustWait = access.mustWait;
		this.serialize = access.serialize;
	}

	// Local change counter also advances within a transaction that shares one entry sequence.
	revision = 0;
	transactionSequence?: number;
	nextSubmissionId = 1;
	seq = 0;

	readonly conversationKeys = new Map<string, ConversationId>();
	conversations: ConversationRecord[] = [];
	readonly entriesByConv = new Map<ConversationId, EntryRecord[]>();
	// Entry IDs are dense and one-based. Committed records never change or escape without a copy.
	entries: EntryRecord[] = [];
	readonly activeRuns = new Map<ConversationId, ActiveRunRecord>();
	readonly submissions = new Map<SubmissionId, SubmissionRecord>();
	readonly submissionsByConv = new Map<ConversationId, SubmissionId[]>();
	readonly submissionByRequest = new Map<string, SubmissionId>();
	readonly states = new Map<ConversationId, Map<string, StateVersion[]>>();
	readonly usage = new Map<ConversationId, { models: Map<string, Usage>; tools: Map<string, Usage> }>();
	readonly memos = new Map<string, JsonValue>();
	readonly signals = new Map<string, SignalEntry>();
	readonly progress = new Map<string, StreamProgressRecord>();
	readonly appendIdempotency = new Map<string, readonly EntryRecord[]>();
	readonly stateIdempotency = new Map<string, JsonValue | undefined>();
	readonly usageIdempotency = new Set<string>();
	readonly boundaryIdempotency = new Map<string, DrainBoundaryResult>();
	readonly settleIdempotency = new Map<string, SettleRunResult>();

	nextSequence(): number {
		return this.transactionSequence ?? ++this.seq;
	}

	requireConversation(id: ConversationId): ConversationRecord {
		const conv = this.conversations[id - 1];
		if (!conv) throw new ConversationNotFound(id);
		return conv;
	}

	submissionIds(id: ConversationId) {
		return requireStored(this.submissionsByConv.get(id), "submission index");
	}
	requireSubmission(id: SubmissionId) {
		return requireStored(this.submissions.get(id), "submission");
	}

	visibleEntry(conversationId: ConversationId, id: EntryId): EntryRecord | undefined {
		let current = this.requireConversation(conversationId);
		const entry = this.entries[id - 1];
		if (!entry || entry.id !== id) return undefined;
		while (current.id !== entry.conversationId) {
			if (current.parentId === undefined || current.forkAtEntryId === undefined || id > current.forkAtEntryId)
				return undefined;
			current = this.requireConversation(current.parentId);
		}
		return entry;
	}

	visitHistory(
		conversationId: ConversationId,
		lower: number,
		upper: number,
		visit: (rows: EntryRecord[], start: number, end: number) => boolean,
	) {
		let current = this.requireConversation(conversationId);
		while (lower <= upper) {
			const rows = requireStored(this.entriesByConv.get(current.id), "entry index");
			if (rows.length) {
				const start = lower === 1 ? 0 : entryOffset(rows, lower);
				const end = upper === Infinity ? rows.length : entryOffset(rows, upper + 1);
				if (start < end && visit(rows, start, end)) return;
			}
			if (current.parentId === undefined || current.forkAtEntryId === undefined) break;
			upper = Math.min(upper, current.forkAtEntryId);
			current = this.requireConversation(current.parentId);
		}
	}

	prepareEntries(conversationId: ConversationId, drafts: readonly EntryDraft[], now: number): EntryRecord[] {
		const created: EntryRecord[] = [];
		for (const draft of drafts) {
			const id = parseEntryId(this.entries.length + created.length + 1);
			const seq = this.transactionSequence ?? this.seq + created.length + 1;
			created.push(materializeEntry(conversationId, id, seq, draft, now));
		}
		return created;
	}

	commitEntries(conversationId: ConversationId, created: readonly EntryRecord[], revision: number): void {
		if (revision !== this.revision) throw new Error("State changed during append");
		const list = requireStored(this.entriesByConv.get(conversationId), "entry index");
		for (const entry of created) {
			list.push(entry);
			this.entries.push(entry);
		}
		if (this.transactionSequence === undefined) this.seq += created.length;
		if (created.length > 0) this.changed();
	}

	appendOne(conversationId: ConversationId, draft: EntryDraft, now: number): EntryRecord {
		const revision = this.revision;
		const id = parseEntryId(this.entries.length + 1);
		const entry = materializeEntry(conversationId, id, this.transactionSequence ?? this.seq + 1, draft, now);
		this.commitEntries(conversationId, [entry], revision);
		return copyEntry(entry);
	}

	appendRaw(conversationId: ConversationId, drafts: readonly EntryDraft[], now: number): EntryRecord[] {
		const revision = this.revision;
		const created = this.prepareEntries(conversationId, drafts, now);
		this.commitEntries(conversationId, created, revision);
		return created.map(copyEntry);
	}

	storeSubmission(id: SubmissionId, record: SubmissionRecord): void {
		this.submissions.set(id, cloneJson(record));
		this.changed();
	}

	resolveAsOfState(ownerConvId: ConversationId, namespace: string, maxSeq: number): StateVersion | undefined {
		let cur: ConversationId | undefined = ownerConvId;
		let seqLimit = maxSeq;
		while (cur !== undefined) {
			const versions = this.states.get(cur)?.get(namespace);
			const found = versions?.findLast((version) => version.seq <= seqLimit);
			if (found) return cur === ownerConvId || found.forkPolicy === "asOf" ? found : undefined;
			const conv: ConversationRecord | undefined = this.conversations[cur - 1];
			if (!conv || conv.parentId === undefined || conv.forkAtEntryId === undefined) break;
			const forkEntry = requireStored(this.entries[conv.forkAtEntryId - 1], "fork entry");
			cur = conv.parentId;
			seqLimit = Math.min(seqLimit, forkEntry.seq);
		}
		return undefined;
	}

	latestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): (EntryRecord & { readonly head: EntryId }) | undefined {
		let marker: (EntryRecord & { readonly head: EntryId }) | undefined;
		this.visitHistory(conversationId, 1, atOrBeforeEntryId ?? Infinity, (rows, start, end) => {
			for (let i = end - 1; i >= start; i--) {
				const entry = requireStored(rows[i], "entry");
				if (entry.head !== undefined) {
					marker = cloneJson({ ...entry, head: entry.head });
					return true;
				}
			}
			return false;
		});
		return marker;
	}
}
