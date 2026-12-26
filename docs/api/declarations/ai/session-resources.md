# packages/ai/src/session-resources.ts

[API index](../../README.md)

Source: [`packages/ai/src/session-resources.ts`](../../../../packages/ai/src/session-resources.ts).

## Symbol `SessionResourceCleanup`

Kind: type.

[Source declaration](../../../../packages/ai/src/session-resources.ts#L1).

```ts
export type SessionResourceCleanup = (sessionId?: string) => void;
```

## Symbol `cleanupSessionResources`

Kind: function.

[Source declaration](../../../../packages/ai/src/session-resources.ts#L9).

```ts
export declare function cleanupSessionResources(sessionId?: string): void;
```

## Symbol `registerSessionResourceCleanup`

Kind: function.

[Source declaration](../../../../packages/ai/src/session-resources.ts#L3).

```ts
export declare function registerSessionResourceCleanup(cleanup: SessionResourceCleanup): () => void;
```

Referenced declarations: [`SessionResourceCleanup`](session-resources.md#symbol-sessionresourcecleanup).
