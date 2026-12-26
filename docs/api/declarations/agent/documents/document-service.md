# packages/agent/src/documents/document-service.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/document-service.ts`](../../../../../packages/agent/src/documents/document-service.ts).

## Symbol `Documents`

Kind: class.

[Source declaration](../../../../../packages/agent/src/documents/document-service.ts#L161).

```ts
export declare class Documents {
	constructor(store: Pick<ConversationStore, "documents">);
	create<D extends DocumentDefinition>(definition: D, address: DocumentAddress<D>, seed?: DocumentValue<D>): Promise<DocumentHandle<D>>;
	open<D extends DocumentDefinition>(definition: D, address: DocumentAddress<D>): Promise<DocumentHandle<D> | undefined>;
	acquire<D extends DocumentDefinition>(definition: D, address: DocumentAddress<D>, seed?: DocumentValue<D>): Promise<DocumentHandle<D>>;
	snapshot(handle: DocumentHandle): Promise<DocumentSnapshot<JsonValue>>;
	read<D extends DocumentDefinition>(handle: DocumentHandle<D>): Promise<DocumentValue<D>>;
	readLive<D extends DocumentDefinition>(handle: DocumentHandle<D>): Promise<{
		value: DocumentValue<D>;
		pending: boolean;
	}>;
	readAt<D extends DocumentDefinition<TSchema, DocumentScope["kind"], "rewindable">>(handle: DocumentHandle<D>, sequence: number): Promise<StoredDocument | undefined>;
	write<D extends DocumentDefinition>(handle: DocumentHandle<D>, value: DocumentValue<D>): Promise<void>;
	update<D extends DocumentDefinition>(handle: DocumentHandle<D>, update: (value: DocumentValue<D>) => DocumentValue<D>): Promise<DocumentValue<D>>;
	retire(handle: DocumentHandle): Promise<void>;
	copy(source: DocumentIdentity, destination: DocumentIdentity): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L163) |
| `create` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L194) |
| `open` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L201) |
| `acquire` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L211) |
| `snapshot` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L218) |
| `read` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L229) |
| `readLive` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L234) |
| `readAt` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L245) |
| `write` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L256) |
| `update` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L260) |
| `retire` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L279) |
| `copy` | [Source](../../../../../packages/agent/src/documents/document-service.ts#L285) |

Referenced declarations: [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`DocumentAddress`](document-contracts.md#symbol-documentaddress), [`DocumentDefinition`](document-contracts.md#symbol-documentdefinition), [`DocumentHandle`](document-contracts.md#symbol-documenthandle), [`DocumentIdentity`](document-contracts.md#symbol-documentidentity), [`DocumentScope`](document-contracts.md#symbol-documentscope), [`DocumentSnapshot`](document-contracts.md#symbol-documentsnapshot), [`DocumentValue`](document-contracts.md#symbol-documentvalue), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`StoredDocument`](document-contracts.md#symbol-storeddocument).

## Symbol `createDocuments`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-service.ts#L309).

```ts
export declare function createDocuments(store: Pick<ConversationStore, "documents">): Documents;
```

Referenced declarations: [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`Documents`](document-service.md#symbol-documents).

## Symbol `defineDocument`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-service.ts#L28).

```ts
export declare function defineDocument<Schema extends TSchema, Scope extends DocumentScope["kind"], History extends DocumentHistory = "rewindable", Keyed extends boolean = false>(options: {
	readonly name: string;
	readonly scope: Scope;
	readonly schema: Schema;
	readonly version?: number;
	readonly history?: History;
	readonly keyed?: Keyed;
	readonly forkPolicy?: DocumentForkPolicy<NoInfer<Scope>, NoInfer<History>>;
	readonly initial: () => Static<Schema>;
	readonly migrate?: (value: JsonValue, fromVersion: number) => unknown;
}): DocumentDefinition<Schema, Scope, History, Keyed>;
```

Referenced declarations: [`DocumentDefinition`](document-contracts.md#symbol-documentdefinition), [`DocumentForkPolicy`](document-contracts.md#symbol-documentforkpolicy), [`DocumentHistory`](document-contracts.md#symbol-documenthistory), [`DocumentScope`](document-contracts.md#symbol-documentscope), [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `documentLifecycle`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-service.ts#L314).

```ts
export declare function documentLifecycle(store: TaskDocumentStore): {
	beforeStart(transition: {
		readonly runId: string;
		readonly restart?: true;
	}, scope: DocumentTerminalScope): Promise<void>;
	beforeTerminal(transition: {
		readonly runId: string;
	}, scope: DocumentTerminalScope): Promise<void>;
};
```

Referenced declarations: [`DocumentTerminalScope`](document-contracts.md#symbol-documentterminalscope), [`TaskDocumentStore`](document-contracts.md#symbol-taskdocumentstore).
