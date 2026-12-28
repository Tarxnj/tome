# packages/spine/src/state/batch.ts

[API index](../../../README.md)

Source: [`packages/spine/src/state/batch.ts`](../../../../../packages/spine/src/state/batch.ts).

## Symbol `ReplicaSchema`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/state/batch.ts#L7).

```ts
export interface ReplicaSchema<Value extends TSchema, Change extends TSchema> {
	readonly value: Value;
	readonly change: Change;
	/** Return the next value without changing the previous one. */
	apply(previous: Static<Value>, change: Static<Change>): Static<Value>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `value` | [Source](../../../../../packages/spine/src/state/batch.ts#L8) |
| `change` | [Source](../../../../../packages/spine/src/state/batch.ts#L9) |
| `apply` | [Source](../../../../../packages/spine/src/state/batch.ts#L11) |
