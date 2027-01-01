import { captureDocumentSelection, selectionFor } from "./document-selection.ts";
import { compareRecordKeys } from "@tome/core/engine";
import { documentFork } from "./fork-documents.ts";
import { type ConversationId, validateStorageKey } from "../conversations/record-ids.ts";
import {
	captureDocumentPage,
	checkedBody,
	checkedSequence,
	detachedDocument,
	detachedIdentity,
	documentKey,
	documentScopeId,
	matchesDocument,
} from "./document-records.ts";
import type {
	DocumentBody,
	DocumentIdentity,
	DocumentKeyPage,
	DocumentSelection,
	DocumentQuery,
	DocumentScope,
	DocumentStorage,
	StoredDocument,
} from "./document-contracts.ts";

type MemoryDocumentContext = {
	check(): void;
	write<T>(operation: () => T): Promise<T>;
	sequence(): number;
	conversation(id: ConversationId): void;
};

function saveVersion(versions: StoredDocument[], record: StoredDocument): void {
	const current = versions.at(-1);
	if (
		current &&
		(current.sequence === record.sequence ||
			(record.history === "latest" && current.history === "latest" && current.incarnation === record.incarnation))
	) {
		versions[versions.length - 1] = record;
	} else {
		versions.push(record);
	}
}

export class MemoryDocumentStorage implements DocumentStorage {
	readonly selectionVersion = 2;
	readonly #context: MemoryDocumentContext;
	#versions = new Map<string, StoredDocument[]>();
	#tasks = new Map<string, "live" | "retired">();
	constructor(context: MemoryDocumentContext) {
		this.#context = context;
	}
	copyFrom(source: MemoryDocumentStorage): void {
		this.#versions = structuredClone(source.#versions);
		this.#tasks = new Map(source.#tasks);
	}
	#assertScope(scope: DocumentScope): void {
		if (scope.kind === "conversation") this.#context.conversation(scope.conversationId);
		if (scope.kind === "task" && this.#tasks.get(scope.runId) !== "live")
			throw new Error(`Task document owner is not live: ${scope.runId}`);
	}
	async snapshot(
		identity: DocumentIdentity,
		options?: { readonly atSequence?: number; readonly expectedIncarnation?: number },
	): Promise<StoredDocument | undefined> {
		this.#context.check();
		checkedSequence(options?.atSequence);
		const versions = this.#versions.get(documentKey(identity));
		const current = versions?.at(-1);
		if (
			options?.expectedIncarnation !== undefined &&
			(!current || current.retired || current.incarnation !== options.expectedIncarnation)
		)
			throw new Error(`Document handle expired: ${identity.name}`);
		const sequence = options?.atSequence;
		const record = sequence === undefined ? current : versions?.findLast((item) => item.sequence <= sequence);
		return record === undefined ? undefined : detachedDocument(record);
	}
	async selectPage(request: DocumentSelection) {
		this.#context.check();
		const page = captureDocumentSelection(request);
		const selection = selectionFor(page);
		const query = { scope: page.scope, name: page.name };
		const rows: StoredDocument[] = [];
		const accept = (versions?: readonly StoredDocument[]) => {
			const row = versions?.at(-1);
			if (!row || !matchesDocument(row, query) || !selection.matches(row)) return;
			rows.push(row);
			if (rows.length === 2 * page.limit) {
				rows.sort(selection.compare);
				rows.length = page.limit;
			}
		};
		if (page.keys) {
			for (const key of new Set(page.keys))
				accept(this.#versions.get(documentKey({ scope: page.scope, name: page.name, key })));
		} else {
			for (const versions of this.#versions.values()) accept(versions);
		}
		return rows.sort(selection.compare).slice(0, page.limit).map(detachedDocument);
	}
	async scanPage(request: DocumentKeyPage) {
		const { scope, name, ...page } = captureDocumentPage(request);
		return this.#scan({ scope, name }, page);
	}
	async scan(query: DocumentQuery = {}): Promise<readonly StoredDocument[]> {
		return this.#scan(query);
	}
	#scan(query: DocumentQuery, page?: Pick<DocumentKeyPage, "after" | "limit">) {
		this.#context.check();
		if (query.scope !== undefined) documentScopeId(query.scope);
		if (query.name !== undefined) validateStorageKey(query.name, "Document name");
		const results = [...this.#versions.values()].flatMap((versions) => {
			const record = versions.at(-1);
			return record &&
				matchesDocument(record, query) &&
				(page?.after === undefined || compareRecordKeys(record.identity.key, page.after) > 0)
				? [record]
				: [];
		});
		results.sort((left, right) => {
			const a = left.identity,
				b = right.identity;
			return (
				compareRecordKeys(a.scope.kind, b.scope.kind) ||
				compareRecordKeys(documentScopeId(a.scope), documentScopeId(b.scope)) ||
				compareRecordKeys(a.name, b.name) ||
				compareRecordKeys(a.key, b.key)
			);
		});
		if (page && results.length > page.limit) results.length = page.limit;
		return results.map(detachedDocument);
	}
	mutate<T>(
		address: DocumentIdentity,
		change: (current: StoredDocument | undefined) => { readonly document?: DocumentBody; readonly result: T },
	): Promise<T> {
		const identity = detachedIdentity(address);
		return this.#context.write(() => {
			this.#context.check();
			const key = documentKey(identity);
			this.#assertScope(identity.scope);
			const versions = this.#versions.get(key) ?? [];
			const current = versions.at(-1);
			const outcome = change(current === undefined ? undefined : detachedDocument(current));
			if (outcome.document !== undefined) {
				const body = checkedBody(outcome.document);
				if (this.#versions.get(key)?.at(-1) !== current) throw new Error("Document changed during update");
				const record = {
					...body,
					identity,
					sequence: this.#context.sequence(),
				};
				saveVersion(versions, record);
				this.#versions.set(key, versions);
			}
			return outcome.result;
		});
	}
	prepareStart(runId: string, restart = false): () => void {
		if (this.#tasks.get(runId) === "retired" && !restart)
			throw new Error(`Task document owner already retired: ${runId}`);
		return () => {
			this.#tasks.set(runId, "live");
		};
	}
	retireTask(runId: string): void {
		this.#tasks.set(runId, "retired");
		const liveVersions: { versions: StoredDocument[]; current: StoredDocument }[] = [];
		for (const versions of this.#versions.values()) {
			const current = versions.at(-1);
			if (current?.identity.scope.kind === "task" && current.identity.scope.runId === runId && !current.retired) {
				liveVersions.push({ versions, current });
			}
		}
		if (liveVersions.length === 0) return;
		const sequence = this.#context.sequence();
		for (const { versions, current } of liveVersions) {
			saveVersion(versions, { ...current, retired: true, sequence });
		}
	}
	fork(
		childId: ConversationId,
		atSequence: number,
		ancestry: readonly { readonly id: ConversationId; readonly maxSequence: number }[],
	): void {
		const fork = documentFork(childId, atSequence);
		for (const ancestor of ancestry) {
			for (const versions of this.#versions.values()) {
				const record = versions.findLast((item) => item.sequence <= ancestor.maxSequence);
				if (record?.identity.scope.kind !== "conversation" || record.identity.scope.conversationId !== ancestor.id)
					continue;
				if (fork.include(record)) {
					const earlier = versions.findLast((item) => item.sequence <= atSequence);
					if (earlier) fork.include(earlier);
				}
			}
		}
		for (const copy of fork.copies()) this.#versions.set(documentKey(copy.identity), [detachedDocument(copy)]);
	}
}
