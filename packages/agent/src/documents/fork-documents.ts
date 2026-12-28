import type { ConversationId } from "../conversations/record-ids.ts";
import type { HistorySegment } from "../store/fork-history.ts";
import type { StoredDocument } from "./document-contracts.ts";

// Visit the nearest conversation first. A retired or private version must still shadow its ancestors.
export function documentFork(child: ConversationId, at: number) {
	const latest = new Map<string, StoredDocument>();
	const historical = new Map<string, StoredDocument>();
	return {
		// True when this key still needs a snapshot from the fork point.
		include(record: StoredDocument): boolean {
			const key = JSON.stringify([record.identity.name, record.identity.key]);
			const current = latest.get(key) ?? record;
			latest.set(key, current);
			if (current.forkPolicy !== "asOf" || historical.has(key)) return false;
			if (record.sequence > at) return true;
			historical.set(key, record);
			return false;
		},
		*copies(): Iterable<StoredDocument> {
			for (const [key, record] of latest) {
				const chosen = record.forkPolicy === "asOf" ? historical.get(key) : record;
				if (!chosen || chosen.retired || chosen.forkPolicy === "initial") continue;
				yield {
					...chosen,
					identity: { ...chosen.identity, scope: { kind: "conversation", conversationId: child } },
					incarnation: 1,
					sequence: at,
				};
			}
		},
	};
}

/** Read at most two snapshots per ancestor, including retired records. Pass validated history from child to root. */
export async function readForkDocuments(
	history: readonly HistorySegment[],
	child: ConversationId,
	at: number,
	read: (id: ConversationId, through: number) => Promise<readonly StoredDocument[]>,
): Promise<Iterable<StoredDocument>> {
	const fork = documentFork(child, at);
	for (const { id, maxSequence } of history) {
		let rewind = false;
		for (const record of await read(id, maxSequence)) {
			if (fork.include(record)) rewind = true;
		}
		if (rewind) {
			for (const record of await read(id, at)) fork.include(record);
		}
	}
	return fork.copies();
}
