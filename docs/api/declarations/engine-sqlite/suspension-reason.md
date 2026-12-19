# packages/engine-sqlite/src/suspension-reason.ts

[API index](../../README.md)

Source: [`packages/engine-sqlite/src/suspension-reason.ts`](../../../../packages/engine-sqlite/src/suspension-reason.ts).

## Symbol `EngineInfrastructureError`

Kind: class.

[Source declaration](../../../../packages/engine-sqlite/src/suspension-reason.ts#L34).

```ts
export declare class EngineInfrastructureError extends Error {
	constructor(cause: unknown);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/engine-sqlite/src/suspension-reason.ts#L35) |

## Symbol `EngineShutdownError`

Kind: class.

[Source declaration](../../../../packages/engine-sqlite/src/suspension-reason.ts#L20).

```ts
export declare class EngineShutdownError extends Error {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/engine-sqlite/src/suspension-reason.ts#L21) |

## Symbol `JournaledStepError`

Kind: class.

[Source declaration](../../../../packages/engine-sqlite/src/suspension-reason.ts#L41).

```ts
export declare class JournaledStepError extends Error {
	readonly code?: string;
	readonly originalName?: string;
	constructor(message: string, code?: string, originalName?: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../packages/engine-sqlite/src/suspension-reason.ts#L42) |
| `originalName` | [Source](../../../../packages/engine-sqlite/src/suspension-reason.ts#L43) |
| `constructor` | [Source](../../../../packages/engine-sqlite/src/suspension-reason.ts#L44) |

## Symbol `LeaseLostError`

Kind: class.

[Source declaration](../../../../packages/engine-sqlite/src/suspension-reason.ts#L27).

```ts
export declare class LeaseLostError extends Error {
	constructor(runId: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/engine-sqlite/src/suspension-reason.ts#L28) |
