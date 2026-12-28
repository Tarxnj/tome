# packages/spine/src/sqlite/ownership.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/ownership.ts`](../../../../../packages/spine/src/sqlite/ownership.ts).

## Symbol `ProcessLock`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/ownership.ts#L5).

```ts
export interface ProcessLock {
	release(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `release` | [Source](../../../../../packages/spine/src/sqlite/ownership.ts#L6) |

## Symbol `processLockHeld`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/ownership.ts#L46).

```ts
export declare function processLockHeld(path: string): boolean;
```

## Symbol `tryProcessLock`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/ownership.ts#L17).

```ts
export declare function tryProcessLock(path: string, mode?: "writer" | "exclusive"): ProcessLock | undefined;
```

Referenced declarations: [`ProcessLock`](ownership.md#symbol-processlock).
