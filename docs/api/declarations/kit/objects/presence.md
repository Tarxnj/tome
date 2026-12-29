# packages/kit/src/objects/presence.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/presence.ts`](../../../../../packages/kit/src/objects/presence.ts).

## Symbol `PresenceOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/presence.ts#L5).

```ts
export interface PresenceOptions {
	/** Values expire unless the authenticated publisher refreshes them. Default 6 seconds. */
	readonly lifetimeMs?: number;
	/** Maximum live publishers across all scopes. Default 512. */
	readonly maxEntries?: number;
	/** Maximum live publishers in one scope. Default 32. */
	readonly maxPerScope?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `lifetimeMs` | [Source](../../../../../packages/kit/src/objects/presence.ts#L7) |
| `maxEntries` | [Source](../../../../../packages/kit/src/objects/presence.ts#L9) |
| `maxPerScope` | [Source](../../../../../packages/kit/src/objects/presence.ts#L11) |

## Symbol `PresenceValue`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/presence.ts#L14).

```ts
export type PresenceValue<T> = {
	readonly key: string;
	readonly value: T;
};
```

## Symbol `createPresence`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/presence.ts#L17).

```ts
export declare function createPresence<S extends TSchema>(schema: S, options?: PresenceOptions): {
	publish(scope: string, key: string, raw: unknown): void;
	snapshot(scope: string): readonly PresenceValue<Static<S>>[];
	remove(scope: string, key: string): void;
	clear(): void;
};
```

Referenced declarations: [`PresenceOptions`](presence.md#symbol-presenceoptions), [`PresenceValue`](presence.md#symbol-presencevalue).
