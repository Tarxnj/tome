import { detachOnce, ListenerSet } from "@tome/spine/observer";
import { jsonEqual } from "@tome/spine/json";
import type { SnapshotSource } from "@tome/spine/state";
import type { DocumentStorage, StoredDocument } from "./document-contracts.ts";
import { documentKey } from "./document-records.ts";

/** A document snapshot that can include a pending local change when requested. */
export type ObservedDocument = StoredDocument & { readonly pending?: true };

type PendingDocument = {
	owner: symbol;
	base: StoredDocument;
	value: StoredDocument["value"];
};
type LocalChanges = {
	drafts: Map<string, PendingDocument>;
	listeners: ListenerSet<[StoredDocument]>;
};

const changes = new WeakMap<DocumentStorage, LocalChanges>();

function local(storage: DocumentStorage) {
	let state = changes.get(storage);
	if (!state) {
		state = { drafts: new Map(), listeners: new ListenerSet() };
		changes.set(storage, state);
	}
	return state;
}

function matches(record: StoredDocument, base: StoredDocument) {
	return (
		!record.retired &&
		record.incarnation === base.incarnation &&
		record.version === base.version &&
		record.sequence === base.sequence &&
		jsonEqual(record.value, base.value)
	);
}

export function withPending(storage: DocumentStorage, record: StoredDocument): ObservedDocument {
	const draft = changes.get(storage)?.drafts.get(documentKey(record.identity));
	if (!draft || !matches(record, draft.base)) return record;
	return { ...record, value: draft.value, pending: true };
}

export function pendingWriter(storage: DocumentStorage, record: StoredDocument) {
	const { drafts, listeners } = local(storage);
	const key = documentKey(record.identity);
	const owner = Symbol();
	return (base: StoredDocument, value?: StoredDocument["value"]) => {
		const previous = drafts.get(key);

		if (value === undefined) {
			if (previous?.owner !== owner) return;
			drafts.delete(key);
		} else {
			if (previous && previous.owner !== owner) {
				if (matches(base, previous.base)) throw new Error("Document already has a pending writer");
				if (base.sequence <= previous.base.sequence) throw new Error("Document changed since the last flush");
			}
			drafts.set(key, { owner, base, value });
		}
		for (const notify of listeners.snapshot()) notify(record);
	};
}

// The durable cursor must still be usable by a new process after a restart.
export function includePending<T>(
	storage: DocumentStorage,
	source: SnapshotSource<T>,
	accept: (record: StoredDocument) => boolean,
	overlay: (value: T) => T,
): SnapshotSource<T> {
	const { listeners } = local(storage);
	let localRevision = 0;
	return {
		...(source.position ? { position: source.position.bind(source) } : {}),
		subscribe(refresh) {
			const stop = source.subscribe?.(refresh);
			const notify = (record: StoredDocument) => {
				if (!accept(record)) return;
				localRevision++;
				refresh();
			};
			const detach = listeners.subscribe(notify);
			return detachOnce(() => {
				detach();
				stop?.();
			});
		},
		async read(context) {
			const snapshot = await source.read(context);
			return { ...snapshot, localRevision, value: overlay(snapshot.value) };
		},
	};
}
