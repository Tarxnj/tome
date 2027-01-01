import { validateStorageKey } from "../conversations/record-ids.ts";
import { copyJson } from "@tome/kit/json";
import type {
	DocumentBody,
	DocumentIdentity,
	DocumentKeyPage,
	DocumentQuery,
	DocumentReader,
	DocumentScope,
	DocumentStorage,
	StoredDocument,
} from "./document-contracts.ts";

export function documentReader(storage: DocumentStorage): DocumentReader {
	return {
		snapshot: storage.snapshot.bind(storage),
		scan: storage.scan.bind(storage),
		...(storage.scanPage && { scanPage: storage.scanPage.bind(storage) }),
		...(storage.selectionVersion && { selectionVersion: storage.selectionVersion }),
		...(storage.selectPage && { selectPage: storage.selectPage.bind(storage) }),
	};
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
		default:
			throw new TypeError("Invalid document scope");
	}
}

export function documentKey(identity: DocumentIdentity): string {
	validateStorageKey(identity.name, "Document name");
	if (!identity.name.trim() || identity.name === "__proto__") throw new TypeError("Invalid document name");
	if (identity.key !== "") validateStorageKey(identity.key, "Document key");
	return JSON.stringify([identity.scope.kind, documentScopeId(identity.scope), identity.name, identity.key]);
}

export function captureDocumentPage({ scope, name, limit, after }: DocumentKeyPage): DocumentKeyPage {
	if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid document page limit");
	const owner = { ...scope };
	documentKey({ scope: owner, name, key: after === undefined ? "" : after });
	return { scope: owner, name, limit, ...(after !== undefined && { after }) };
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

export function detachedIdentity(identity: DocumentIdentity): DocumentIdentity {
	return { scope: { ...identity.scope }, name: identity.name, key: identity.key };
}

export function detachedDocument(record: StoredDocument): StoredDocument {
	return {
		...record,
		identity: detachedIdentity(record.identity),
		value: copyJson(record.value),
	};
}

type Policy = Pick<DocumentBody, "history" | "forkPolicy">;

export function checkedPolicy(history: unknown, forkPolicy: unknown): Policy {
	if (history !== "rewindable" && history !== "latest") throw new TypeError("Invalid document history");
	if (forkPolicy !== "asOf" && forkPolicy !== "current" && forkPolicy !== "initial")
		throw new TypeError("Invalid document fork policy");
	if (history === "latest" && forkPolicy === "asOf")
		throw new TypeError("The asOf fork policy requires rewindable history");
	return { history, forkPolicy };
}

export function checkedBody(
	body: Omit<DocumentBody, keyof Policy> & { history: unknown; forkPolicy: unknown },
): DocumentBody {
	if (!Number.isSafeInteger(body.incarnation) || body.incarnation < 1)
		throw new TypeError("Document incarnation must be a positive safe integer");
	if (!Number.isSafeInteger(body.version) || body.version < 1)
		throw new TypeError("Document version must be a positive safe integer");
	if (typeof body.retired !== "boolean") throw new TypeError("Invalid document retirement marker");
	return {
		incarnation: body.incarnation,
		version: body.version,
		...checkedPolicy(body.history, body.forkPolicy),
		retired: body.retired,
		value: copyJson(body.value),
	};
}
