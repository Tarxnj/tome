# packages/ai/src/utils/abort-signals.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/abort-signals.ts`](../../../../../packages/ai/src/utils/abort-signals.ts).

## Symbol `CombinedAbortSignal`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/abort-signals.ts#L1).

```ts
export interface CombinedAbortSignal {
	signal?: AbortSignal;
	cleanup: () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/ai/src/utils/abort-signals.ts#L2) |
| `cleanup` | [Source](../../../../../packages/ai/src/utils/abort-signals.ts#L3) |

## Symbol `combineAbortSignals`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/abort-signals.ts#L5).

```ts
export declare function combineAbortSignals(signals: readonly (AbortSignal | undefined)[]): CombinedAbortSignal;
```

Referenced declarations: [`CombinedAbortSignal`](abort-signals.md#symbol-combinedabortsignal).
