# packages/agent/src/observations.ts

[API index](../../README.md)

Source: [`packages/agent/src/observations.ts`](../../../../packages/agent/src/observations.ts).

## Symbol `CompactionProgress`

Kind: type.

[Source declaration](../../../../packages/agent/src/observations.ts#L156).

```ts
export type CompactionProgress = {
	readonly runId: string;
	readonly mode: "manual" | "blocking" | "background";
	/** Time of a scheduled summary retry in Unix milliseconds. */
	readonly retryAt?: number;
};
```

## Symbol `DocumentWatchOptions`

Kind: type.

[Source declaration](../../../../packages/agent/src/observations.ts#L27).

```ts
export type DocumentWatchOptions = SnapshotWatchOptions & {
	readonly includePending?: boolean;
};
```

Referenced declarations: [`SnapshotWatchOptions`](../spine/state/index.md#symbol-snapshotwatchoptions).

## Symbol `TaskGraphView`

Kind: type.

[Source declaration](../../../../packages/agent/src/observations.ts#L124).

```ts
export type TaskGraphView = {
	readonly rootRunIds: TaskGraph["rootRunIds"];
	readonly nodes: readonly Pick<TaskNode, "runId" | "workflow" | "status" | "blocked" | "parentRunId" | "parentClosePolicy">[];
	readonly conversations: TaskTreeView["conversations"];
};
```

Referenced declarations: [`TaskGraph`](../core/engine/task-tree.md#symbol-taskgraph), [`TaskNode`](../core/engine/task-tree.md#symbol-tasknode), [`TaskTreeView`](observations.md#symbol-tasktreeview).

## Symbol `TaskTreeView`

Kind: type.

[Source declaration](../../../../packages/agent/src/observations.ts#L20).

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

## Symbol `compactionMode`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L164).

```ts
export declare function compactionMode(reason: CompactionReason, blocking: boolean): CompactionProgress["mode"];
```

Referenced declarations: [`CompactionProgress`](observations.md#symbol-compactionprogress), [`CompactionReason`](agents/agent-options.md#symbol-compactionreason).

## Symbol `readActiveCompactions`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L169).

```ts
export declare function readActiveCompactions(engine: DurableEngine, context?: Context): Promise<readonly (CompactionProgress & {
	readonly conversationId: ConversationId;
})[]>;
```

Referenced declarations: [`CompactionProgress`](observations.md#symbol-compactionprogress), [`Context`](../spine/context/index.md#symbol-context), [`ConversationId`](conversations/record-ids.md#symbol-conversationid), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine).

## Symbol `readTaskGraph`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L149).

```ts
export declare function readTaskGraph(engine: DurableEngine, context?: Context): Promise<TaskGraphView>;
```

Referenced declarations: [`Context`](../spine/context/index.md#symbol-context), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`TaskGraphView`](observations.md#symbol-taskgraphview).

## Symbol `watchDocument`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L30).

```ts
export declare function watchDocument(store: ConversationStore, identity: DocumentIdentity, options?: DocumentWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<ObservedDocument | undefined>>>;
```

Referenced declarations: [`Context`](../spine/context/index.md#symbol-context), [`ConversationStore`](store/conversation-store.md#symbol-conversationstore), [`DocumentIdentity`](documents/document-contracts.md#symbol-documentidentity), [`DocumentWatchOptions`](observations.md#symbol-documentwatchoptions), [`NativeWatchHandle`](../spine/state/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../spine/state/index.md#symbol-observationframe), [`ObservedDocument`](documents/pending-writes.md#symbol-observeddocument).

## Symbol `watchDocuments`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L58).

```ts
export declare function watchDocuments(store: ConversationStore, query?: DocumentQuery, options?: DocumentWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<readonly ObservedDocument[]>>>;
```

Referenced declarations: [`Context`](../spine/context/index.md#symbol-context), [`ConversationStore`](store/conversation-store.md#symbol-conversationstore), [`DocumentQuery`](documents/document-contracts.md#symbol-documentquery), [`DocumentWatchOptions`](observations.md#symbol-documentwatchoptions), [`NativeWatchHandle`](../spine/state/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../spine/state/index.md#symbol-observationframe), [`ObservedDocument`](documents/pending-writes.md#symbol-observeddocument).

## Symbol `watchTaskGraph`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L198).

```ts
export declare function watchTaskGraph(engine: DurableEngine, options?: SnapshotWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<TaskGraphView>>>;
```

Referenced declarations: [`Context`](../spine/context/index.md#symbol-context), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`NativeWatchHandle`](../spine/state/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../spine/state/index.md#symbol-observationframe), [`SnapshotWatchOptions`](../spine/state/index.md#symbol-snapshotwatchoptions), [`TaskGraphView`](observations.md#symbol-taskgraphview).

## Symbol `watchTaskTree`

Kind: function.

[Source declaration](../../../../packages/agent/src/observations.ts#L109).

```ts
export declare function watchTaskTree(engine: DurableEngine, rootRunId: string, options?: SnapshotWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<TaskTreeView>>>;
```

Referenced declarations: [`Context`](../spine/context/index.md#symbol-context), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`NativeWatchHandle`](../spine/state/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../spine/state/index.md#symbol-observationframe), [`SnapshotWatchOptions`](../spine/state/index.md#symbol-snapshotwatchoptions), [`TaskTreeView`](observations.md#symbol-tasktreeview).
