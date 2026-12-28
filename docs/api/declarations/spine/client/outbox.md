# packages/spine/src/client/outbox.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/outbox.ts`](../../../../../packages/spine/src/client/outbox.ts).

## Symbol `OfflineConflict`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/outbox.ts#L25).

```ts
export interface OfflineConflict {
	readonly id: string;
	readonly reason: "conflict" | "audience" | "uncertain";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/spine/src/client/outbox.ts#L26) |
| `reason` | [Source](../../../../../packages/spine/src/client/outbox.ts#L27) |

## Symbol `OfflineStorage`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/outbox.ts#L6).

```ts
export interface OfflineStorage {
	readonly length: number;
	key(index: number): string | null;
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `length` | [Source](../../../../../packages/spine/src/client/outbox.ts#L7) |
| `key` | [Source](../../../../../packages/spine/src/client/outbox.ts#L8) |
| `getItem` | [Source](../../../../../packages/spine/src/client/outbox.ts#L9) |
| `setItem` | [Source](../../../../../packages/spine/src/client/outbox.ts#L10) |
| `removeItem` | [Source](../../../../../packages/spine/src/client/outbox.ts#L11) |

## Symbol `OfflineTarget`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/outbox.ts#L29).

```ts
export interface OfflineTarget<T> {
	read(key: string): Promise<OfflineVersion<T>>;
	/** Commit only if this revision and audience are still current. Reject any mismatch. */
	write(key: string, expected: number, value: T, audience: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/spine/src/client/outbox.ts#L30) |
| `write` | [Source](../../../../../packages/spine/src/client/outbox.ts#L32) |

Referenced declarations: [`OfflineVersion`](outbox.md#symbol-offlineversion).

## Symbol `OfflineVersion`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/outbox.ts#L13).

```ts
export interface OfflineVersion<T> {
	readonly value: T;
	readonly revision: number;
	/** An opaque description of who may read the result. Changes require human review. */
	readonly audience: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `value` | [Source](../../../../../packages/spine/src/client/outbox.ts#L14) |
| `revision` | [Source](../../../../../packages/spine/src/client/outbox.ts#L15) |
| `audience` | [Source](../../../../../packages/spine/src/client/outbox.ts#L17) |

## Symbol `Outbox`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/outbox.ts#L34).

```ts
export interface Outbox<T> {
	stage(key: string, base: OfflineVersion<T>, value: T): string;
	pending(): PendingEdit<T>[];
	discard(id: string): void;
	flush(target: OfflineTarget<T>): Promise<OfflineConflict[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `stage` | [Source](../../../../../packages/spine/src/client/outbox.ts#L35) |
| `pending` | [Source](../../../../../packages/spine/src/client/outbox.ts#L36) |
| `discard` | [Source](../../../../../packages/spine/src/client/outbox.ts#L37) |
| `flush` | [Source](../../../../../packages/spine/src/client/outbox.ts#L38) |

Referenced declarations: [`OfflineConflict`](outbox.md#symbol-offlineconflict), [`OfflineTarget`](outbox.md#symbol-offlinetarget), [`OfflineVersion`](outbox.md#symbol-offlineversion), [`PendingEdit`](outbox.md#symbol-pendingedit).

## Symbol `PendingEdit`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/outbox.ts#L19).

```ts
export interface PendingEdit<T> {
	readonly id: string;
	readonly key: string;
	readonly base: OfflineVersion<T>;
	readonly value: T;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/spine/src/client/outbox.ts#L20) |
| `key` | [Source](../../../../../packages/spine/src/client/outbox.ts#L21) |
| `base` | [Source](../../../../../packages/spine/src/client/outbox.ts#L22) |
| `value` | [Source](../../../../../packages/spine/src/client/outbox.ts#L23) |

Referenced declarations: [`OfflineVersion`](outbox.md#symbol-offlineversion).

## Symbol `openOutbox`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/outbox.ts#L47).

```ts
export declare function openOutbox<S extends TSchema>(schema: S, scope: string, storage: OfflineStorage): Outbox<Static<S>>;
```

Referenced declarations: [`OfflineStorage`](outbox.md#symbol-offlinestorage), [`Outbox`](outbox.md#symbol-outbox).
