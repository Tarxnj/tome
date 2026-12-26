# packages/spine/src/diagnostics/node.ts

[API index](../../../README.md)

Source: [`packages/spine/src/diagnostics/node.ts`](../../../../../packages/spine/src/diagnostics/node.ts).

## Symbol `RecordingLimits`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/diagnostics/node.ts#L7).

```ts
export interface RecordingLimits {
	readonly maxEntries?: number;
	readonly maxAgeMs?: number;
	readonly reportSize?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `maxEntries` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L8) |
| `maxAgeMs` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L9) |
| `reportSize` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L10) |

## Symbol `RecordingSnapshot`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/diagnostics/node.ts#L13).

```ts
export interface RecordingSnapshot<T> {
	enabled: boolean;
	count: number;
	entries: T[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `enabled` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L14) |
| `count` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L15) |
| `entries` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L16) |

## Symbol `SqliteRecorder`

Kind: class.

[Source declaration](../../../../../packages/spine/src/diagnostics/node.ts#L20).

```ts
export declare class SqliteRecorder<T extends {
	readonly at: number;
}> {
	constructor(path: string, parse: (value: unknown) => T, limits?: RecordingLimits);
	get epoch(): number;
	subscribe(listener: (epoch: number) => void): () => boolean;
	record(epoch: number, entry: T): void;
	setEnabled(enabled: boolean): void;
	clear(): void;
	snapshot(): RecordingSnapshot<T>;
	/** All retained events, newest first. Retention and opt-in rules still apply. */
	history(): readonly T[];
	protected unavailable(): Error;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L36) |
| `epoch` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L54) |
| `subscribe` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L57) |
| `record` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L92) |
| `setEnabled` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L136) |
| `clear` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L140) |
| `snapshot` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L157) |
| `history` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L161) |
| `unavailable` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L183) |
| `close` | [Source](../../../../../packages/spine/src/diagnostics/node.ts#L195) |

Referenced declarations: [`RecordingLimits`](node.md#symbol-recordinglimits), [`RecordingSnapshot`](node.md#symbol-recordingsnapshot).
