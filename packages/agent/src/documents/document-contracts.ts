import type { JsonValue } from "@tome/kit/json";
import type { RunTerminalScope } from "@tome/core/engine";
import type { Static, TSchema } from "typebox";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { ForkStatePolicy } from "../conversations/conversation-records.ts";

/** Identifies the session, conversation or task that owns a document. */
export type DocumentScope =
	| { readonly kind: "session"; readonly sessionId: string }
	| { readonly kind: "conversation"; readonly conversationId: ConversationId }
	| { readonly kind: "task"; readonly runId: string };
/** Retain the latest value only or allow historical reads. */
export type DocumentHistory = "latest" | "rewindable";
/** The owner scope, definition name and key that locate a document. */
export type DocumentIdentity = {
	readonly scope: DocumentScope;
	readonly name: string;
	readonly key: string;
};
/** Stored data and lifecycle metadata, excluding the address and store sequence. */
export type DocumentBody = {
	readonly incarnation: number;
	readonly version: number;
	readonly history: DocumentHistory;
	readonly forkPolicy: ForkStatePolicy;
	readonly retired: boolean;
	readonly value: JsonValue;
};
/** A document body at a specific identity and store sequence. */
export type StoredDocument = DocumentBody & {
	readonly identity: DocumentIdentity;
	readonly sequence: number;
};
/** Select documents by scope or name and optionally include retired records. */
export type DocumentQuery = {
	readonly scope?: DocumentScope;
	readonly name?: string;
	readonly includeRetired?: boolean;
};
/** One collection in ascending key order. An omitted boundary includes the empty document key. */
export type DocumentKeyPage = Pick<DocumentIdentity, "scope" | "name"> & {
	readonly after?: string;
	readonly limit: number;
};
/** A scalar field of a stored JSON value. */
export type DocumentScalar = null | boolean | number | string;
type DocumentOrder = { readonly field: string; readonly direction: "asc" | "desc" };
/** A keyset page with optional key and field intersections. A missing sort field orders as null. */
export type DocumentSelection = Pick<DocumentIdentity, "scope" | "name"> & {
	readonly limit: number;
	readonly keys?: readonly string[];
	readonly filters: readonly {
		readonly field: string;
		/** An omitted operation matches any of the given scalar values. */
		readonly op?:
			| "notIn"
			| "lt"
			| "lte"
			| "gt"
			| "gte"
			| "isNull"
			| "isNotNull"
			| "contains"
			| "startsWith"
			| "endsWith";
		readonly values: readonly DocumentScalar[];
	}[];
	readonly order?: DocumentOrder;
	readonly thenBy?: readonly DocumentOrder[];
	readonly after?: {
		readonly key: string;
		readonly value?: DocumentScalar;
		readonly thenValues?: readonly DocumentScalar[];
	};
};
/** Storage operations for reading an individual snapshot or scanning a collection. */
export interface DocumentReader {
	snapshot(
		identity: DocumentIdentity,
		options?: { readonly atSequence?: number; readonly expectedIncarnation?: number },
	): Promise<StoredDocument | undefined>;
	scan(query?: DocumentQuery): Promise<readonly StoredDocument[]>;
	/** Return up to limit current, non-retired records strictly after the given key. */
	scanPage?(page: DocumentKeyPage): Promise<readonly StoredDocument[]>;
	/** Version 2 adds named filter operations and multiple sort fields. Omit to receive only equality and membership requests. */
	readonly selectionVersion?: 2;
	/** Return the exact selection or undefined to request a portable query. Never return partial matches. */
	selectPage?(page: DocumentSelection): Promise<readonly StoredDocument[] | undefined>;
}
/** Adds atomic read-modify-write operations to the document reader. */
export interface DocumentStorage extends DocumentReader {
	mutate<T>(
		identity: DocumentIdentity,
		change: (current: StoredDocument | undefined) => { readonly document?: DocumentBody; readonly result: T },
	): Promise<T>;
}
/** Only conversations fork. Copying an older version requires retained history. */
export type DocumentForkPolicy<
	Scope extends DocumentScope["kind"],
	History extends DocumentHistory,
> = Scope extends "conversation"
	? History extends "rewindable"
		? ForkStatePolicy
		: Exclude<ForkStatePolicy, "asOf">
	: "initial";

/** Describes a document's schema, owner scope, initial value and history policy. */
export type DocumentDefinition<
	Schema extends TSchema = TSchema,
	Scope extends DocumentScope["kind"] = DocumentScope["kind"],
	History extends DocumentHistory = DocumentHistory,
	Keyed extends boolean = boolean,
> = {
	readonly name: string;
	readonly scope: Scope;
	readonly schema: Schema;
	readonly version: number;
	readonly history: History;
	readonly keyed: Keyed;
	readonly forkPolicy: DocumentForkPolicy<Scope, History>;
	readonly initial: () => Static<Schema>;
	readonly migrate?: (value: JsonValue, fromVersion: number) => unknown;
};
/** Required scope IDs and key inferred from a document definition. */
export type DocumentAddress<D extends DocumentDefinition> = Omit<Extract<DocumentScope, { kind: D["scope"] }>, "kind"> &
	(D["keyed"] extends true ? { readonly key: string } : { readonly key?: never });
/** Infer a document's value type from its schema. */
export type DocumentValue<D extends DocumentDefinition> = Static<D["schema"]>;
export const documentHandleBrand: unique symbol = Symbol("TomeDocumentHandle");
/** Refers to one incarnation. A retired handle cannot silently address a replacement. */
export type DocumentHandle<D extends DocumentDefinition = DocumentDefinition> = {
	readonly definition: D;
	readonly identity: DocumentIdentity;
	readonly incarnation: number;
	readonly [documentHandleBrand]: true;
};
/** A typed value and the version, sequence and incarnation observed with it. */
export type DocumentSnapshot<T> = {
	readonly value: T;
	readonly version: number;
	readonly sequence: number;
	readonly incarnation: number;
};
/** Transaction shared with the run that owns the document. */
export type DocumentTerminalScope = RunTerminalScope;
/** Prepare document ownership and retirement as part of a task transition. */
export interface TaskDocumentStore {
	prepareTaskDocumentStart(
		runId: string,
		scope: DocumentTerminalScope,
		options?: { readonly restart?: true },
	): Promise<void>;
	prepareTaskDocumentRetirement(runId: string, scope: DocumentTerminalScope): Promise<void>;
}
