import { compareRecordKeys } from "@tome/core/engine";
import { copyJson } from "@tome/spine/json";
import { type ConversationId, validateStorageKey } from "../conversations/record-ids.ts";
import {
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

export class MemoryDocumentStorage implements DocumentStorage {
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
	async scan(query: DocumentQuery = {}): Promise<readonly StoredDocument[]> {
		this.#context.check();
		if (query.scope !== undefined) documentScopeId(query.scope);
		if (query.name !== undefined) validateStorageKey(query.name, "Document name");
		const results = [...this.#versions.values()].flatMap((versions) => {
			const record = versions.at(-1);
			return record && matchesDocument(record, query) ? [detachedDocument(record)] : [];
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
		return results;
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
				const record = {
					...body,
					identity,
					sequence: this.#context.sequence(),
				};
				if (versions.at(-1)?.sequence === record.sequence) versions[versions.length - 1] = record;
				else versions.push(record);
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
			const record = { ...current, retired: true, sequence };
			if (current.sequence === sequence) versions[versions.length - 1] = record;
			else versions.push(record);
		}
	}
	fork(
		childId: ConversationId,
		atSequence: number,
		ancestry: readonly { readonly id: ConversationId; readonly maxSequence: number }[],
	): void {
		const candidates = new Map<string, StoredDocument>();
		for (const ancestor of ancestry) {
			for (const versions of this.#versions.values()) {
				const record = versions.findLast((item) => item.sequence <= ancestor.maxSequence);
				if (record?.identity.scope.kind !== "conversation" || record.identity.scope.conversationId !== ancestor.id)
					continue;
				const key = JSON.stringify([record.identity.name, record.identity.key]);
				if (!candidates.has(key)) candidates.set(key, record);
			}
		}
		for (const record of candidates.values()) {
			if (record.forkPolicy === "initial") continue;
			let chosen: StoredDocument | undefined = record;
			if (record.forkPolicy === "asOf") {
				chosen = undefined;
				for (const ancestor of ancestry) {
					const identity = {
						...record.identity,
						scope: { kind: "conversation" as const, conversationId: ancestor.id },
					};
					chosen = this.#versions
						.get(documentKey(identity))
						?.findLast((item) => item.sequence <= Math.min(atSequence, ancestor.maxSequence));
					if (chosen) break;
				}
			}
			if (!chosen || chosen.retired || chosen.forkPolicy === "initial") continue;
			const identity = { ...record.identity, scope: { kind: "conversation" as const, conversationId: childId } };
			this.#versions.set(documentKey(identity), [
				{ ...chosen, identity, incarnation: 1, sequence: atSequence, value: copyJson(chosen.value) },
			]);
		}
	}
}
