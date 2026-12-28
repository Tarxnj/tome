# packages/agent/src/store/fork-history.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/fork-history.ts`](../../../../../packages/agent/src/store/fork-history.ts).

## Symbol `ForkLink`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/store/fork-history.ts#L5).

```ts
export interface ForkLink {
	readonly parentId: number | null;
	readonly boundaryId: number | null;
	readonly ownerId: number | null;
	readonly sequence: number | null;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `parentId` | [Source](../../../../../packages/agent/src/store/fork-history.ts#L6) |
| `boundaryId` | [Source](../../../../../packages/agent/src/store/fork-history.ts#L7) |
| `ownerId` | [Source](../../../../../packages/agent/src/store/fork-history.ts#L8) |
| `sequence` | [Source](../../../../../packages/agent/src/store/fork-history.ts#L9) |

## Symbol `HistorySegment`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/store/fork-history.ts#L13).

```ts
export interface HistorySegment {
	readonly id: ConversationId;
	readonly maxId: number | null;
	readonly maxSequence: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/agent/src/store/fork-history.ts#L14) |
| `maxId` | [Source](../../../../../packages/agent/src/store/fork-history.ts#L15) |
| `maxSequence` | [Source](../../../../../packages/agent/src/store/fork-history.ts#L16) |

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `readForkHistory`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/fork-history.ts#L20).

```ts
export declare function readForkHistory(start: ConversationId, read: (id: ConversationId) => Promise<ForkLink | undefined>): Promise<HistorySegment[]>;
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ForkLink`](fork-history.md#symbol-forklink), [`HistorySegment`](fork-history.md#symbol-historysegment).
