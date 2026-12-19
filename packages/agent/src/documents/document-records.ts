import { validateStorageKey } from "../conversations/record-ids.ts";
import { copyJson } from "@tome/core/json";
import type {
	DocumentBody,
	DocumentIdentity,
	DocumentQuery,
	DocumentReader,
	DocumentScope,
	DocumentStorage,
	StoredDocument,
} from "./document-contracts.ts";

export function documentReader(storage: DocumentStorage): DocumentReader {
	return { snapshot: storage.snapshot.bind(storage), scan: storage.scan.bind(storage) };
}

export function documentScopeId(scope: DocumentScope): string {
	switch (scope.kind) {
		case "session":
			validateStorageKey(scope.sessionId, "Document session ID");
			if (!scope.sessionId.trim()) throw new TypeError("Document session ID must not be empty");
			return scope.sessionId;
		case "task":
			validateStorageKey(scope.runId, "Document run ID");
			if (!scope.runId.trim()) throw new TypeError("Document run ID must not be empty");
			return scope.runId;
		case "conversation":
			if (!Number.isSafeInteger(scope.conversationId) || scope.conversationId < 1)
				throw new TypeError("Invalid document conversation ID");
			return String(scope.conversationId);
	}
}

export function documentKey(identity: DocumentIdentity): string {
	validateStorageKey(identity.name, "Document name");
	if (!identity.name.trim() || identity.name === "__proto__") throw new TypeError("Invalid document name");
	if (identity.key !== "") validateStorageKey(identity.key, "Document key");
	return JSON.stringify([identity.scope.kind, documentScopeId(identity.scope), identity.name, identity.key]);
}

export function matchesDocument(record: StoredDocument, query: DocumentQuery): boolean {
	return (
		(query.includeRetired === true || !record.retired) &&
		(query.name === undefined || query.name === record.identity.name) &&
		(query.scope === undefined ||
			(query.scope.kind === record.identity.scope.kind &&
				documentScopeId(query.scope) === documentScopeId(record.identity.scope)))
	);
}

export function checkedSequence(sequence: number | undefined): void {
	if (sequence !== undefined && (!Number.isSafeInteger(sequence) || sequence < 0))
		throw new TypeError("Document sequence must be a non-negative safe integer");
}

export function detachedDocument(record: StoredDocument): StoredDocument {
	return {
		...record,
		identity: { ...record.identity, scope: { ...record.identity.scope } },
		value: copyJson(record.value),
	};
}

export function checkedBody(body: DocumentBody): DocumentBody {
	if (!Number.isSafeInteger(body.incarnation) || body.incarnation < 1)
		throw new TypeError("Document incarnation must be a positive safe integer");
	if (!Number.isSafeInteger(body.version) || body.version < 1)
		throw new TypeError("Document version must be a positive safe integer");
	if (body.history !== "latest" && body.history !== "rewindable") throw new TypeError("Invalid document history");
	if (body.forkPolicy !== "asOf" && body.forkPolicy !== "current" && body.forkPolicy !== "initial")
		throw new TypeError("Invalid document fork policy");
	if (typeof body.retired !== "boolean") throw new TypeError("Invalid document retirement marker");
	return {
		incarnation: body.incarnation,
		version: body.version,
		history: body.history,
		forkPolicy: body.forkPolicy,
		retired: body.retired,
		value: copyJson(body.value),
	};
}
