# packages/agent/src/documents/document-contracts.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/document-contracts.ts`](../../../../../packages/agent/src/documents/document-contracts.ts).

## Symbol `DocumentAddress`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L125).

```ts
export type DocumentAddress<D extends DocumentDefinition> = Omit<Extract<DocumentScope, {
	kind: D["scope"];
}>, "kind"> & (D["keyed"] extends true ? {
	readonly key: string;
} : {
	readonly key?: never;
});
```

Referenced declarations: [`DocumentDefinition`](document-contracts.md#symbol-documentdefinition), [`DocumentScope`](document-contracts.md#symbol-documentscope).

## Symbol `DocumentBody`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L21).

```ts
export type DocumentBody = {
	readonly incarnation: number;
	readonly version: number;
	readonly history: DocumentHistory;
	readonly forkPolicy: ForkStatePolicy;
	readonly retired: boolean;
	readonly value: JsonValue;
};
```

Referenced declarations: [`DocumentHistory`](document-contracts.md#symbol-documenthistory), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../kit/json.md#symbol-jsonvalue).

## Symbol `DocumentDefinition`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L108).

```ts
export type DocumentDefinition<Schema extends TSchema = TSchema, Scope extends DocumentScope["kind"] = DocumentScope["kind"], History extends DocumentHistory = DocumentHistory, Keyed extends boolean = boolean> = {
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
```

Referenced declarations: [`DocumentForkPolicy`](document-contracts.md#symbol-documentforkpolicy), [`DocumentHistory`](document-contracts.md#symbol-documenthistory), [`DocumentScope`](document-contracts.md#symbol-documentscope), [`JsonValue`](../../kit/json.md#symbol-jsonvalue).

## Symbol `DocumentForkPolicy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L98).

```ts
export type DocumentForkPolicy<Scope extends DocumentScope["kind"], History extends DocumentHistory> = Scope extends "conversation" ? History extends "rewindable" ? ForkStatePolicy : Exclude<ForkStatePolicy, "asOf"> : "initial";
```

Referenced declarations: [`DocumentHistory`](document-contracts.md#symbol-documenthistory), [`DocumentScope`](document-contracts.md#symbol-documentscope), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy).

## Symbol `DocumentHandle`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L131).

```ts
export type DocumentHandle<D extends DocumentDefinition = DocumentDefinition> = {
	readonly definition: D;
	readonly identity: DocumentIdentity;
	readonly incarnation: number;
	readonly [documentHandleBrand]: true;
};
```

Referenced declarations: [`DocumentDefinition`](document-contracts.md#symbol-documentdefinition), [`DocumentIdentity`](document-contracts.md#symbol-documentidentity), [`documentHandleBrand`](document-contracts.md#symbol-documenthandlebrand).

## Symbol `DocumentHistory`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L13).

```ts
export type DocumentHistory = "latest" | "rewindable";
```

## Symbol `DocumentIdentity`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L15).

```ts
export type DocumentIdentity = {
	readonly scope: DocumentScope;
	readonly name: string;
	readonly key: string;
};
```

Referenced declarations: [`DocumentScope`](document-contracts.md#symbol-documentscope).

## Symbol `DocumentKeyPage`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L41).

```ts
export type DocumentKeyPage = Pick<DocumentIdentity, "scope" | "name"> & {
	readonly after?: string;
	readonly limit: number;
};
```

Referenced declarations: [`DocumentIdentity`](document-contracts.md#symbol-documentidentity).

## Symbol `DocumentOrder`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L47).

```ts
type DocumentOrder = {
	readonly field: string;
	readonly direction: "asc" | "desc";
};
```

## Symbol `DocumentQuery`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L35).

```ts
export type DocumentQuery = {
	readonly scope?: DocumentScope;
	readonly name?: string;
	readonly includeRetired?: boolean;
};
```

Referenced declarations: [`DocumentScope`](document-contracts.md#symbol-documentscope).

## Symbol `DocumentReader`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L77).

```ts
export interface DocumentReader {
	snapshot(identity: DocumentIdentity, options?: {
		readonly atSequence?: number;
		readonly expectedIncarnation?: number;
	}): Promise<StoredDocument | undefined>;
	scan(query?: DocumentQuery): Promise<readonly StoredDocument[]>;
	/** Return up to limit current, non-retired records strictly after the given key. */
	scanPage?(page: DocumentKeyPage): Promise<readonly StoredDocument[]>;
	/** Version 2 adds named filter operations and multiple sort fields. Omit to receive only equality and membership requests. */
	readonly selectionVersion?: 2;
	/** Return the exact selection or undefined to request a portable query. Never return partial matches. */
	selectPage?(page: DocumentSelection): Promise<readonly StoredDocument[] | undefined>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `snapshot` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L78) |
| `scan` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L82) |
| `scanPage` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L84) |
| `selectionVersion` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L86) |
| `selectPage` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L88) |

Referenced declarations: [`DocumentIdentity`](document-contracts.md#symbol-documentidentity), [`DocumentKeyPage`](document-contracts.md#symbol-documentkeypage), [`DocumentQuery`](document-contracts.md#symbol-documentquery), [`DocumentSelection`](document-contracts.md#symbol-documentselection), [`StoredDocument`](document-contracts.md#symbol-storeddocument).

## Symbol `DocumentScalar`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L46).

```ts
export type DocumentScalar = null | boolean | number | string;
```

## Symbol `DocumentScope`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L8).

```ts
export type DocumentScope = {
	readonly kind: "session";
	readonly sessionId: string;
} | {
	readonly kind: "conversation";
	readonly conversationId: ConversationId;
} | {
	readonly kind: "task";
	readonly runId: string;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `DocumentSelection`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L49).

```ts
export type DocumentSelection = Pick<DocumentIdentity, "scope" | "name"> & {
	readonly limit: number;
	readonly keys?: readonly string[];
	readonly filters: readonly {
		readonly field: string;
		/** An omitted operation matches any of the given scalar values. */
		readonly op?: "notIn" | "lt" | "lte" | "gt" | "gte" | "isNull" | "isNotNull" | "contains" | "startsWith" | "endsWith";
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
```

Referenced declarations: [`DocumentIdentity`](document-contracts.md#symbol-documentidentity), [`DocumentOrder`](document-contracts.md#symbol-documentorder), [`DocumentScalar`](document-contracts.md#symbol-documentscalar).

## Symbol `DocumentSnapshot`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L138).

```ts
export type DocumentSnapshot<T> = {
	readonly value: T;
	readonly version: number;
	readonly sequence: number;
	readonly incarnation: number;
};
```

## Symbol `DocumentStorage`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L91).

```ts
export interface DocumentStorage extends DocumentReader {
	mutate<T>(identity: DocumentIdentity, change: (current: StoredDocument | undefined) => {
		readonly document?: DocumentBody;
		readonly result: T;
	}): Promise<T>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `mutate` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L92) |

Referenced declarations: [`DocumentBody`](document-contracts.md#symbol-documentbody), [`DocumentIdentity`](document-contracts.md#symbol-documentidentity), [`DocumentReader`](document-contracts.md#symbol-documentreader), [`StoredDocument`](document-contracts.md#symbol-storeddocument).

## Symbol `DocumentTerminalScope`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L145).

```ts
export type DocumentTerminalScope = RunTerminalScope;
```

Referenced declarations: [`RunTerminalScope`](../../core/engine/durable-engine.md#symbol-runterminalscope).

## Symbol `DocumentValue`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L128).

```ts
export type DocumentValue<D extends DocumentDefinition> = Static<D["schema"]>;
```

Referenced declarations: [`DocumentDefinition`](document-contracts.md#symbol-documentdefinition).

## Symbol `StoredDocument`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L30).

```ts
export type StoredDocument = DocumentBody & {
	readonly identity: DocumentIdentity;
	readonly sequence: number;
};
```

Referenced declarations: [`DocumentBody`](document-contracts.md#symbol-documentbody), [`DocumentIdentity`](document-contracts.md#symbol-documentidentity).

## Symbol `TaskDocumentStore`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L147).

```ts
export interface TaskDocumentStore {
	prepareTaskDocumentStart(runId: string, scope: DocumentTerminalScope, options?: {
		readonly restart?: true;
	}): Promise<void>;
	prepareTaskDocumentRetirement(runId: string, scope: DocumentTerminalScope): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `prepareTaskDocumentStart` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L148) |
| `prepareTaskDocumentRetirement` | [Source](../../../../../packages/agent/src/documents/document-contracts.ts#L153) |

Referenced declarations: [`DocumentTerminalScope`](document-contracts.md#symbol-documentterminalscope).

## Symbol `documentHandleBrand`

Kind: value.

[Source declaration](../../../../../packages/agent/src/documents/document-contracts.ts#L129).

```ts
declare const documentHandleBrand: unique symbol;
```
