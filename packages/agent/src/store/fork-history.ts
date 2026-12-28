import { conversationId, entryId, type ConversationId, type EntryId } from "../conversations/record-ids.ts";
import { ConversationNotFound } from "../errors.ts";

/** A conversation's fork and the entry it names, read together in the same transaction. */
export interface ForkLink {
	readonly parentId: number | null;
	readonly boundaryId: number | null;
	readonly ownerId: number | null;
	readonly sequence: number | null;
}

/** Inclusive limits on the entries and state inherited from one conversation. */
export interface HistorySegment {
	readonly id: ConversationId;
	readonly maxId: number | null;
	readonly maxSequence: number;
}

/** Resolve the visible history from child to root. A missing or unrelated fork entry invalidates the entire read. */
export async function readForkHistory(
	start: ConversationId,
	read: (id: ConversationId) => Promise<ForkLink | undefined>,
): Promise<HistorySegment[]> {
	const segments: HistorySegment[] = [];
	// A fork can name a grandparent's entry. Each intervening fork must include it.
	const inherited = new Map<ConversationId, EntryId>();
	let id = start;
	let maxId: number | null = null;
	let maxSequence = Number.MAX_SAFE_INTEGER;
	for (;;) {
		const link = await read(id);
		if (!link) {
			if (id === start) throw new ConversationNotFound(start);
			throw new Error("Missing conversation fork parent");
		}
		segments.push({ id, maxId, maxSequence });
		inherited.delete(id);
		if (link.parentId === null) {
			if (link.boundaryId !== null || inherited.size) throw new Error("Invalid conversation fork ancestry");
			return segments;
		}
		if (link.boundaryId === null) throw new Error(`Missing fork boundary for conversation ${id}`);
		const parent = conversationId(link.parentId);
		const boundary = entryId(link.boundaryId);
		// Both SQL stores allocate conversation IDs in creation order.
		if (parent >= id) throw new Error(`Cycle or invalid fork parent for conversation ${id}`);
		for (const required of inherited.values()) {
			if (required > boundary) throw new Error("Conversation fork is beyond its parent's history");
		}
		const { ownerId, sequence } = link;
		if (ownerId === null || sequence === null || !Number.isSafeInteger(sequence) || sequence < 0) {
			throw new Error("Missing or invalid conversation fork entry");
		}
		inherited.set(conversationId(ownerId), boundary);
		maxId = Math.min(maxId ?? boundary, boundary);
		maxSequence = Math.min(maxSequence, sequence);
		id = parent;
	}
}
