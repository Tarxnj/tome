import type { Context } from "@tome/kit/context";
import { entryId, type EntryId } from "./record-ids.ts";
import type { Cursor, EntryQuery, EntryRecord, Page } from "./conversation-records.ts";

export const MAX_SNAPSHOT_ENTRIES = 10_000;

/** One display item in a transcript assembled from stored entries. */
export type TranscriptItem =
	| { readonly kind: "entry"; readonly entry: EntryRecord }
	| { readonly kind: "gap"; readonly after: EntryId; readonly upTo: EntryId }
	| { readonly kind: "earlier" };

/** Saved entries and a position from which to load older history. */
export type ConversationSnapshot = {
	readonly entries: readonly EntryRecord[];
	readonly before?: EntryId;
};

/** Ordered items currently available for rendering. */
export type TranscriptView = {
	readonly items: readonly TranscriptItem[];
};

/** Fetch a range of history for the transcript. */
export type EntryLoader = (
	query: Omit<EntryQuery, "conversationId">,
	limit: number,
	context: Context,
) => Promise<Page<EntryRecord, Cursor>>;

/** Set the number of entries requested per history page. */
export type ConversationTranscriptOptions = { readonly pageSize?: number };
function continuation(page: Page<EntryRecord, Cursor>): EntryId | undefined {
	if (page.next === undefined) return;
	const last = page.items.at(-1);
	if (!last) throw new Error("Transcript loader returned an empty page with a continuation");
	return last.id;
}

type TranscriptGap = Extract<TranscriptItem, { kind: "gap" }>;
type TranscriptEntry = Extract<TranscriptItem, { kind: "entry" }>;
const EARLIER: TranscriptItem = Object.freeze({ kind: "earlier" });

// Each span covers (after, through]. The gap label uses the first visible row, which can
// be farther away than the last missing ID when conversations share the ID sequence.
type TranscriptSpan = { after: number; through: number; upTo: number; rows: readonly TranscriptEntry[] };

function combine(held: TranscriptSpan, page: TranscriptSpan): TranscriptSpan {
	// Overlap is immutable. Retain the existing row objects so expanding history keeps UI state.
	const left = page.after < held.after ? page : held;
	const prefix =
		page.after >= held.after
			? []
			: page.through === held.after
				? page.rows
				: page.rows.filter(({ entry }) => entry.id <= held.after);
	const suffix =
		page.through <= held.through
			? []
			: held.through === page.after
				? page.rows
				: page.rows.filter(({ entry }) => entry.id > held.through);
	return {
		after: left.after,
		through: Math.max(page.through, held.through),
		upTo: left.upTo,
		rows: prefix.length ? prefix.concat(held.rows, suffix) : held.rows.concat(suffix),
	};
}

/** Assemble a transcript incrementally as history pages arrive. */
export class ConversationTranscript {
	readonly #loader: EntryLoader;
	readonly #pageSize: number;
	readonly #loading = new Map<number | "earlier", Promise<TranscriptView>>();
	readonly #spans: TranscriptSpan[] = [];
	#view: TranscriptView = { items: [] };

	constructor(load: EntryLoader, options?: ConversationTranscriptOptions) {
		this.#pageSize = options?.pageSize ?? 50;
		if (!Number.isSafeInteger(this.#pageSize) || this.#pageSize < 1) {
			throw new RangeError(`Page size must be an integer >= 1, got ${this.#pageSize}`);
		}
		this.#loader = load;
	}

	get newest(): EntryId | undefined {
		const tail = this.#spans.at(-1)?.through;
		return tail === undefined || tail === -Infinity ? undefined : entryId(tail);
	}

	/** A bounded snapshot or watch window after the latest covered entry or cursor. */
	get window(): { readonly after?: EntryId; readonly limit: number } {
		const after = this.newest;
		return { ...(after === undefined ? {} : { after }), limit: Math.min(this.#pageSize, MAX_SNAPSHOT_ENTRIES) };
	}

	merge(snapshot: ConversationSnapshot): TranscriptView {
		const after = snapshot.before ?? -Infinity;
		const through = snapshot.entries.at(-1)?.id ?? after;
		const tail = this.#spans.at(-1);
		if (tail && !snapshot.entries.length && through <= tail.through) return this.#view;
		// A later cursor supersedes an empty tail without splitting its outstanding gap.
		if (tail && tail.after === tail.through && after > tail.through) this.#spans.pop();
		return this.#cover(after, through, snapshot.entries);
	}

	loadEarlier(context: Context): Promise<TranscriptView> {
		const low = this.#spans[0]?.after;
		if (low === undefined) return Promise.reject(new Error("ConversationTranscript: merge a snapshot first"));
		if (low === -Infinity) return Promise.resolve(this.#view);
		return this.#once("earlier", async () => {
			const page = await this.#loader({ maxEntryId: entryId(low), order: "descending" }, this.#pageSize, context);
			const entries = [...page.items].reverse();
			const last = continuation(page);
			const from = last === undefined ? -Infinity : last - 1;
			return this.#cover(from, low, entries);
		});
	}

	fillGap(gap: TranscriptGap, context: Context): Promise<TranscriptView> {
		if (!this.#spans.length) return Promise.reject(new Error("ConversationTranscript: merge a snapshot first"));
		let previous: TranscriptSpan | undefined;
		for (const span of this.#spans) {
			const after = previous?.through;
			previous = span;
			const end = span.after;
			if (after === undefined || end <= gap.after || after + 1 >= gap.upTo) continue;
			return this.#once(after, async () => {
				const page = await this.#loader(
					{ minEntryId: entryId(after + 1), maxEntryId: entryId(end), order: "ascending" },
					this.#pageSize,
					context,
				);
				const through = continuation(page) ?? end;
				return this.#cover(after, through, page.items);
			});
		}
		return Promise.resolve(this.#view);
	}

	#once(key: number | "earlier", load: () => Promise<TranscriptView>): Promise<TranscriptView> {
		const running = this.#loading.get(key);
		if (running) return running;
		const pending = Promise.resolve()
			.then(load)
			.finally(() => this.#loading.delete(key));
		this.#loading.set(key, pending);
		return pending;
	}

	#cover(after: number, through: number, entries: readonly EntryRecord[]): TranscriptView {
		const spans = this.#spans;
		const first = spans.findIndex((span) => span.through >= after);
		const start = first < 0 ? spans.length : first;
		const held = spans[start];
		if (held && held.after <= after && through <= held.through) return this.#view;

		let part: TranscriptSpan = {
			after,
			through,
			upTo: entries[0]?.id ?? after + 1,
			rows: entries.map((entry) => ({ kind: "entry", entry })),
		};
		let end = start;
		for (let span = held; span && span.after <= through; span = spans[end]) {
			part = combine(span, part);
			end++;
		}
		spans.splice(start, end - start, part);
		const items = spans.length === 1 && part.after === -Infinity ? part.rows : this.#render();
		const prior = this.#view.items;
		if (items.length === prior.length && items.every((item, index) => item === prior[index])) return this.#view;
		this.#view = { items };
		return this.#view;
	}

	#render(): TranscriptItem[] {
		const items: TranscriptItem[] = [];
		const gaps = new Map<number, TranscriptGap>();
		if (this.#spans.length > 1) {
			for (const row of this.#view.items) if (row.kind === "gap") gaps.set(row.after, row);
		}
		let previous: TranscriptSpan | undefined;
		for (const span of this.#spans) {
			if (previous) {
				const prior = gaps.get(previous.through);
				items.push(
					prior?.upTo === span.upTo
						? prior
						: { kind: "gap", after: entryId(previous.through), upTo: entryId(span.upTo) },
				);
			} else if (span.after !== -Infinity) items.push(EARLIER);
			for (const row of span.rows) items.push(row);
			previous = span;
		}
		return items;
	}
}
