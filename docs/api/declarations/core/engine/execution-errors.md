# packages/core/src/engine/execution-errors.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/execution-errors.ts`](../../../../../packages/core/src/engine/execution-errors.ts).

## Symbol `EngineShutdownError`

Kind: class.

[Source declaration](../../../../../packages/core/src/engine/execution-errors.ts#L3).

```ts
export declare class EngineShutdownError extends Error {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/core/src/engine/execution-errors.ts#L4) |

## Symbol `JournaledStepError`

Kind: class.

[Source declaration](../../../../../packages/core/src/engine/execution-errors.ts#L19).

```ts
export declare class JournaledStepError extends Error {
	readonly code?: string;
	readonly originalName?: string;
	/** Restore optional error fields only when their stored type matches. */
	static restore(value: unknown): JournaledStepError;
	constructor(message: string, code?: string, originalName?: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../../packages/core/src/engine/execution-errors.ts#L20) |
| `originalName` | [Source](../../../../../packages/core/src/engine/execution-errors.ts#L21) |
| `restore` | [Source](../../../../../packages/core/src/engine/execution-errors.ts#L24) |
| `constructor` | [Source](../../../../../packages/core/src/engine/execution-errors.ts#L32) |

## Symbol `LeaseLostError`

Kind: class.

[Source declaration](../../../../../packages/core/src/engine/execution-errors.ts#L11).

```ts
export declare class LeaseLostError extends Error {
	constructor(runId: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/core/src/engine/execution-errors.ts#L12) |

## Symbol `extractErrorMeta`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/execution-errors.ts#L41).

```ts
export declare function extractErrorMeta(error: unknown): {
	readonly message: string;
	readonly name?: string;
	readonly code?: string;
};
```
