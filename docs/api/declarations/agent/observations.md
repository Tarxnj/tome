# packages/agent/src/observations.ts

[API index](../../README.md)

Source: [`packages/agent/src/observations.ts`](../../../../packages/agent/src/observations.ts).

## Symbol `DocumentWatchOptions`

Kind: type.

[Source declaration](../../../../packages/agent/src/observations.ts#L20).

```ts
export type DocumentWatchOptions = SnapshotWatchOptions & {
	readonly includePending?: boolean;
};
```

Referenced declarations: [`SnapshotWatchOptions`](../core/snapshots.md#symbol-snapshotwatchoptions).

## Symbol `TaskTreeView`

Kind: type.

[Source declaration](../../../../packages/agent/src/observations.ts#L13).

```ts
export type TaskTreeView = TaskTree & {
	/** Associations from the known tome workflow protocol; custom inputs are not interpreted. */
	readonly conversations: readonly {
		readonly runId: string;
		readonly conversationId: ConversationId;
	}[];
};
```

Referenced declarations: [`ConversationId`](conversations/record-ids.md#symbol-conversationid), [`TaskTree`](../core/engine/task-tree.md#symbol-tasktree).

## Symbol `watchDocument`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L23).

```ts
export declare function watchDocument(store: ConversationStore, identity: DocumentIdentity, options?: DocumentWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<ObservedDocument | undefined>>>;
```

Referenced declarations: [`Context`](../core/context/index.md#symbol-context), [`ConversationStore`](store/conversation-store.md#symbol-conversationstore), [`DocumentIdentity`](documents/document-contracts.md#symbol-documentidentity), [`DocumentWatchOptions`](observations.md#symbol-documentwatchoptions), [`NativeWatchHandle`](../core/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../core/snapshots.md#symbol-observationframe), [`ObservedDocument`](documents/pending-writes.md#symbol-observeddocument).

## Symbol `watchDocuments`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L51).

```ts
export declare function watchDocuments(store: ConversationStore, query?: DocumentQuery, options?: DocumentWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<readonly ObservedDocument[]>>>;
```

Referenced declarations: [`Context`](../core/context/index.md#symbol-context), [`ConversationStore`](store/conversation-store.md#symbol-conversationstore), [`DocumentQuery`](documents/document-contracts.md#symbol-documentquery), [`DocumentWatchOptions`](observations.md#symbol-documentwatchoptions), [`NativeWatchHandle`](../core/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../core/snapshots.md#symbol-observationframe), [`ObservedDocument`](documents/pending-writes.md#symbol-observeddocument).

## Symbol `watchTaskTree`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L78).

```ts
export declare function watchTaskTree(engine: DurableEngine, rootRunId: string, options?: SnapshotWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<TaskTreeView>>>;
```

Referenced declarations: [`Context`](../core/context/index.md#symbol-context), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`NativeWatchHandle`](../core/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../core/snapshots.md#symbol-observationframe), [`SnapshotWatchOptions`](../core/snapshots.md#symbol-snapshotwatchoptions), [`TaskTreeView`](observations.md#symbol-tasktreeview).
