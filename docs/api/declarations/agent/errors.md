# packages/agent/src/errors.ts

[API index](../../README.md)

Source: [`packages/agent/src/errors.ts`](../../../../packages/agent/src/errors.ts).

## Symbol `ConversationBusy`

Kind: class.

[Source declaration](../../../../packages/agent/src/errors.ts#L2).

```ts
export declare class ConversationBusy extends Error {
	readonly conversationId: number;
	constructor(conversationId: number, message?: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `conversationId` | [Source](../../../../packages/agent/src/errors.ts#L3) |
| `constructor` | [Source](../../../../packages/agent/src/errors.ts#L4) |

## Symbol `ConversationIdle`

Kind: class.

[Source declaration](../../../../packages/agent/src/errors.ts#L12).

```ts
export declare class ConversationIdle extends Error {
	readonly conversationId: number;
	constructor(conversationId: number, message?: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `conversationId` | [Source](../../../../packages/agent/src/errors.ts#L13) |
| `constructor` | [Source](../../../../packages/agent/src/errors.ts#L14) |

## Symbol `ConversationNotFound`

Kind: class.

[Source declaration](../../../../packages/agent/src/errors.ts#L22).

```ts
export declare class ConversationNotFound extends Error {
	readonly conversationId: number;
	constructor(conversationId: number);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `conversationId` | [Source](../../../../packages/agent/src/errors.ts#L23) |
| `constructor` | [Source](../../../../packages/agent/src/errors.ts#L24) |

## Symbol `EntryNotVisible`

Kind: class.

[Source declaration](../../../../packages/agent/src/errors.ts#L32).

```ts
export declare class EntryNotVisible extends Error {
	readonly conversationId: number;
	readonly entryId: number;
	constructor(conversationId: number, entryId: number);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `conversationId` | [Source](../../../../packages/agent/src/errors.ts#L33) |
| `entryId` | [Source](../../../../packages/agent/src/errors.ts#L34) |
| `constructor` | [Source](../../../../packages/agent/src/errors.ts#L35) |

## Symbol `NestedCallConflict`

Kind: class.

[Source declaration](../../../../packages/agent/src/errors.ts#L44).

```ts
export declare class NestedCallConflict extends Error {
	readonly key: string;
	constructor(key: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `key` | [Source](../../../../packages/agent/src/errors.ts#L45) |
| `constructor` | [Source](../../../../packages/agent/src/errors.ts#L46) |

## Symbol `RuntimeClosedError`

Kind: class.

[Source declaration](../../../../packages/agent/src/errors.ts#L54).

```ts
export declare class RuntimeClosedError extends Error {
	constructor(message?: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/agent/src/errors.ts#L55) |

## Symbol `errorMessage`

Kind: function.

[Source declaration](../../../../packages/agent/src/errors.ts#L62).

```ts
export declare function errorMessage(error: unknown): string;
```
