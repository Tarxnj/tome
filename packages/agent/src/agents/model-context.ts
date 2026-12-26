import type { Message, ToolCall, ToolResultMessage } from "@tome/ai";
import type { Context } from "@tome/spine/context";
import { SystemEntry } from "../conversations/entries.ts";
import { EntryNotVisible } from "../errors.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import { entryId as parseEntryId, type ConversationId, type EntryId } from "../conversations/record-ids.ts";
import type {
	ContextEdit,
	ContextView,
	Cursor,
	EntryQuery,
	EntryRecord,
} from "../conversations/conversation-records.ts";

/** The active head and last entry used to reconstruct a model request. */
export type ContextBounds = {
	readonly head: (EntryRecord & { readonly head: EntryId }) | undefined;
	readonly tail: EntryId;
};

/** Entries and edits that produced the current model context, including pending messages. */
export type ContextRange = {
	readonly bounds: ContextBounds;
	readonly entries: readonly EntryRecord[];
	readonly view: ContextView;
	readonly edited: ReadonlySet<EntryId>;
	readonly settled: readonly Message[];
	readonly open: readonly Message[];
	readonly baseline: Message | null | undefined;
};

const frozen = new WeakSet<object>();
function freeze<T>(value: T): T {
	if (value !== null && typeof value === "object" && !frozen.has(value)) {
		for (const child of Object.values(value)) freeze(child);
		Object.freeze(value);
		frozen.add(value);
	}
	return value;
}

const emptyView = (): ContextView => ({ head: undefined, entries: [], contributions: [], messages: [] });

async function scanAllEntries(
	store: ConversationStore,
	id: ConversationId,
	query: Omit<EntryQuery, "conversationId">,
	context?: Context,
): Promise<EntryRecord[]> {
	const items: EntryRecord[] = [];
	let cursor: Cursor | undefined;
	do {
		const page = await store.scanEntries({ ...query, conversationId: id, order: "ascending" }, 256, cursor, context);
		items.push(...page.items);
		cursor = page.next;
	} while (cursor !== undefined);
	return items;
}

function selectActive(bounds: ContextBounds, items: readonly EntryRecord[]): readonly EntryRecord[] {
	return bounds.head ? [bounds.head, ...items.filter((item) => item.head === undefined)] : items;
}

function entryContribution(entry: EntryRecord, edit: ContextEdit | undefined): readonly Message[] {
	const messages = edit?.action === "omit" ? [] : edit?.action === "replace" ? edit.messages : (entry.model ?? []);
	return Object.freeze(
		messages.filter(
			(message) =>
				message.role !== "assistant" ||
				(message.stopReason !== "aborted" && message.stopReason !== "error" && message.stopReason !== "deferred"),
		),
	);
}

function baselineSystem(head: ContextBounds["head"], items: readonly EntryRecord[]): Message | null | undefined {
	for (const item of items) {
		if (head && item.id <= head.id) continue;
		if (SystemEntry.is(item)) return item.model?.find((message) => message.role === "system") ?? null;
		if (
			head === undefined &&
			(item.model?.some((message) => message.role === "system") ||
				item.edits?.some(
					(edit) => edit.action === "replace" && edit.messages.some((message) => message.role === "system"),
				))
		)
			return null;
	}
	return undefined;
}

function leadingSystem(messages: Message[], base: Message | null | undefined): Message[] {
	const index = messages.findIndex((message) => message.role === "system");
	const first = messages[index];
	if (index <= 0 || !first || (first !== base && messages.slice(0, index).some((message) => message.role !== "user")))
		return messages;
	return [first, ...messages.slice(0, index), ...messages.slice(index + 1)];
}

function splitSettled(
	before: readonly Message[],
	pending: readonly Message[],
): { settled: readonly Message[]; open: readonly Message[] } {
	const last = pending.findLastIndex((message) => message.role === "assistant");
	return last <= 0
		? { settled: before, open: pending }
		: {
				settled: [...before, ...orderToolResults(pending.slice(0, last))],
				open: pending.slice(last),
			};
}

function deriveRange(bounds: ContextBounds, entries: readonly EntryRecord[]): ContextRange {
	const edits = new Map<EntryId, ContextEdit>();
	for (const entry of entries) for (const edit of entry.edits ?? []) edits.set(edit.target, edit);
	const active = selectActive(bounds, entries);
	const contributions = active.map((entry) => entryContribution(entry, edits.get(entry.id)));
	const parts = splitSettled([], contributions.flat());
	const base = baselineSystem(bounds.head, active);
	return {
		bounds,
		entries,
		edited: new Set(edits.keys()),
		...parts,
		baseline: base,
		view: {
			head: bounds.head,
			entries: active,
			contributions,
			messages: leadingSystem([...parts.settled, ...orderToolResults(parts.open)], base),
		},
	};
}

function extendRange(previous: ContextRange, bounds: ContextBounds, added: readonly EntryRecord[]): ContextRange {
	const entries = [...previous.entries, ...added];
	if (added.some((item) => item.edits !== undefined || item.head !== undefined || previous.edited.has(item.id))) {
		return deriveRange(bounds, entries);
	}
	const contributions = added.map((item) => entryContribution(item, undefined));
	const parts = splitSettled(previous.settled, [...previous.open, ...contributions.flat()]);
	const base = previous.baseline === undefined ? baselineSystem(bounds.head, added) : previous.baseline;
	return {
		bounds,
		entries,
		edited: previous.edited,
		...parts,
		baseline: base,
		view: {
			head: bounds.head,
			entries: [...previous.view.entries, ...added],
			contributions: [...previous.view.contributions, ...contributions],
			messages: leadingSystem([...parts.settled, ...orderToolResults(parts.open)], base),
		},
	};
}

/** Reuse an already assembled context when a conversation advances. */
export class ContextCache {
	readonly #entries = new Map<ConversationId, ContextRange>();
	readonly #maxSize: number;

	constructor(maxSize = 64) {
		if (!Number.isSafeInteger(maxSize) || maxSize < 0)
			throw new RangeError("Cache size must be a nonnegative safe integer");
		this.#maxSize = maxSize;
	}

	get(id: ConversationId): ContextRange | undefined {
		const found = this.#entries.get(id);
		if (found) {
			this.#entries.delete(id);
			this.#entries.set(id, found);
		}
		return found;
	}

	set(id: ConversationId, range: ContextRange): void {
		this.#entries.delete(id);
		this.#entries.set(id, range);
		if (this.#entries.size > this.#maxSize) {
			const oldest = this.#entries.keys().next();
			if (!oldest.done) this.#entries.delete(oldest.value);
		}
	}

	delete(id: ConversationId): void {
		this.#entries.delete(id);
	}

	clear(): void {
		this.#entries.clear();
	}
}

// Each store allocates its own conversation and entry IDs. A cache may outlive either store.
const rangesByStore = new WeakMap<ConversationStore, WeakMap<ContextRange, ConversationId>>();

/** Reconstruct the messages visible to the model, applying context cuts and edits. */
export async function readContext(
	store: ConversationStore,
	id: ConversationId,
	options?: { readonly at?: EntryId; readonly cache?: ContextCache },
	context?: Context,
): Promise<ContextView> {
	let tail = options?.at;
	if (tail === undefined) {
		tail = await store.latestEntryId(id, context);
	} else if ((await store.getEntry(id, tail, context)) === undefined) {
		throw new EntryNotVisible(id, tail);
	}
	if (tail === undefined) return emptyView();

	const head = await store.findLatestHeadMarker(id, tail, context);
	const bounds: ContextBounds = { head: head ? freeze(head) : undefined, tail };
	const cached = options?.cache?.get(id);
	const previous = cached && rangesByStore.get(store)?.get(cached) === id ? cached : undefined;

	let range: ContextRange;
	if (!previous || previous.bounds.head?.id !== bounds.head?.id) {
		const entries = freeze(
			await scanAllEntries(
				store,
				id,
				{
					...(bounds.head === undefined ? {} : { minEntryId: bounds.head.head }),
					maxEntryId: bounds.tail,
				},
				context,
			),
		);
		range = deriveRange(bounds, entries);
	} else if (bounds.tail === previous.bounds.tail) {
		range = previous;
	} else if (bounds.tail < previous.bounds.tail) {
		range = deriveRange(
			bounds,
			previous.entries.filter((item) => item.id <= bounds.tail),
		);
	} else {
		const added = freeze(
			await scanAllEntries(
				store,
				id,
				{
					minEntryId: parseEntryId(Math.max(previous.bounds.tail + 1, bounds.head?.head ?? 0)),
					maxEntryId: bounds.tail,
				},
				context,
			),
		);
		range = extendRange(previous, bounds, added);
	}

	if (options?.cache && options.at === undefined && range !== previous) {
		let ranges = rangesByStore.get(store);
		if (!ranges) {
			ranges = new WeakMap();
			rangesByStore.set(store, ranges);
		}
		ranges.set(range, id);
		options.cache.set(id, range);
	}

	return {
		head: range.view.head,
		entries: [...range.view.entries],
		contributions: [...range.view.contributions],
		messages: [...range.view.messages],
	};
}

/** Put results in the order of the assistant's corresponding tool calls. */
export function orderToolResults(messages: readonly Message[]): Message[] {
	const result: Message[] = [];
	for (const [position, message] of messages.entries()) {
		if (message.role === "toolResult") continue;
		result.push(message);
		if (message.role !== "assistant") continue;
		const calls = message.content.filter((content): content is ToolCall => content.type === "toolCall");
		if (!calls.length) continue;
		const replies = new Map<string, ToolResultMessage>();
		for (let next = position + 1; next < messages.length; next++) {
			const reply = messages[next];
			if (!reply || reply.role === "assistant") break;
			if (reply.role === "toolResult" && !replies.has(reply.toolCallId)) replies.set(reply.toolCallId, reply);
		}
		for (const call of calls) {
			result.push(
				replies.get(call.id) ??
					freeze({
						role: "toolResult",
						toolCallId: call.id,
						toolName: call.name,
						content: [
							{ type: "text", text: "Tool result unavailable: history ends before this call completed." },
						],
						isError: true,
						details: { reason: "missing_result" },
						timestamp: message.timestamp,
					}),
			);
		}
	}
	return result;
}
