# packages/agent/src/conversations/state.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/state.ts`](../../../../../packages/agent/src/conversations/state.ts).

## Symbol `defineState`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/state.ts#L8).

```ts
export declare function defineState<T>(options: {
	readonly namespace: string;
	readonly initial: () => T;
	readonly forkPolicy?: ForkStatePolicy;
}): StateDefinition<T>;
```

Referenced declarations: [`ForkStatePolicy`](conversation-records.md#symbol-forkstatepolicy), [`StateDefinition`](conversation-records.md#symbol-statedefinition).
