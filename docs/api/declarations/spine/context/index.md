# packages/spine/src/context/index.ts

[API index](../../../README.md)

Source: [`packages/spine/src/context/index.ts`](../../../../../packages/spine/src/context/index.ts).

## Symbol `BACKGROUND_CONTEXT`

Kind: value.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L65).

```ts
declare const BACKGROUND_CONTEXT: Context;
```

Referenced declarations: [`Context`](index.md#symbol-context).

## Symbol `Context`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L8).

```ts
export interface Context {
	readonly abortSignal: AbortSignal | undefined;
	readonly telemetry: TelemetrySpan;
	value<T>(key: ContextKey<T>): T | undefined;
	toString(): string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `abortSignal` | [Source](../../../../../packages/spine/src/context/index.ts#L9) |
| `telemetry` | [Source](../../../../../packages/spine/src/context/index.ts#L10) |
| `value` | [Source](../../../../../packages/spine/src/context/index.ts#L11) |
| `toString` | [Source](../../../../../packages/spine/src/context/index.ts#L12) |

Referenced declarations: [`ContextKey`](index.md#symbol-contextkey), [`TelemetrySpan`](../../telemetry/index.md#symbol-telemetryspan).

## Symbol `ContextKey`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L3).

```ts
export interface ContextKey<T> {
	readonly token: symbol;
	readonly valueType?: (value: T) => T;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `token` | [Source](../../../../../packages/spine/src/context/index.ts#L4) |
| `valueType` | [Source](../../../../../packages/spine/src/context/index.ts#L5) |

## Symbol `TODO_CONTEXT`

Kind: value.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L66).

```ts
declare const TODO_CONTEXT: Context;
```

Referenced declarations: [`Context`](index.md#symbol-context).

## Symbol `awaitWithContext`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L113).

```ts
export declare function awaitWithContext<T>(work: Promise<T>, context: Context): Promise<T>;
```

Referenced declarations: [`Context`](index.md#symbol-context).

## Symbol `createContextKey`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L15).

```ts
export declare function createContextKey<T>(description: string): ContextKey<T>;
```

Referenced declarations: [`ContextKey`](index.md#symbol-contextkey).

## Symbol `traceIn`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L79).

```ts
export declare function traceIn<T>(options: SpanOptions, fn: (context: Context) => T | Promise<T>, context: Context): Promise<T>;
```

Referenced declarations: [`Context`](index.md#symbol-context), [`SpanOptions`](../../telemetry/index.md#symbol-spanoptions).

## Symbol `withAbortSignal`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L87).

```ts
export declare function withAbortSignal(signal: AbortSignal, parent: Context): Context;
```

Referenced declarations: [`Context`](index.md#symbol-context).

## Symbol `withCancel`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L100).

```ts
export declare function withCancel(parent: Context): {
	readonly context: Context;
	readonly cancel: (reason?: unknown) => void;
};
```

Referenced declarations: [`Context`](index.md#symbol-context).

## Symbol `withContextValue`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L68).

```ts
export declare function withContextValue<T>(key: ContextKey<T>, stored: T, parent: Context): Context;
```

Referenced declarations: [`Context`](index.md#symbol-context), [`ContextKey`](index.md#symbol-contextkey).

## Symbol `withTelemetry`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L72).

```ts
export declare function withTelemetry<T extends TelemetrySpan>(telemetry: T, context: Context): Context & {
	readonly telemetry: T;
};
```

Referenced declarations: [`Context`](index.md#symbol-context), [`TelemetrySpan`](../../telemetry/index.md#symbol-telemetryspan).

## Symbol `withoutAbortSignal`

Kind: function.

[Source declaration](../../../../../packages/spine/src/context/index.ts#L96).

```ts
export declare function withoutAbortSignal(parent: Context): Context;
```

Referenced declarations: [`Context`](index.md#symbol-context).
