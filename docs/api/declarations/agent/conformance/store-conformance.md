# packages/agent/src/conformance/store-conformance.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conformance/store-conformance.ts`](../../../../../packages/agent/src/conformance/store-conformance.ts).

## Symbol `StoreConformanceRunner`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/conformance/store-conformance.ts#L8).

```ts
export interface StoreConformanceRunner {
	readonly describe: (name: string, suite: () => void) => unknown;
	readonly it: (name: string, test: () => Promise<void>) => unknown;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `describe` | [Source](../../../../../packages/agent/src/conformance/store-conformance.ts#L9) |
| `it` | [Source](../../../../../packages/agent/src/conformance/store-conformance.ts#L10) |

## Symbol `registerStoreConformance`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conformance/store-conformance.ts#L18).

```ts
export declare function registerStoreConformance(runner: StoreConformanceRunner, name: string, withStore: (use: (store: ConversationStore) => Promise<void>) => Promise<void>): void;
```

Referenced declarations: [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`StoreConformanceRunner`](store-conformance.md#symbol-storeconformancerunner).
