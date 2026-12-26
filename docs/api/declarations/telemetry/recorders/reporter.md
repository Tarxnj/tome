# packages/telemetry/src/recorders/reporter.ts

[API index](../../../README.md)

Source: [`packages/telemetry/src/recorders/reporter.ts`](../../../../../packages/telemetry/src/recorders/reporter.ts).

## Symbol `FinishedSpan`

Kind: type.

[Source declaration](../../../../../packages/telemetry/src/recorders/reporter.ts#L6).

```ts
export type FinishedSpan = {
	readonly trace: string;
	readonly id: string;
	readonly parent?: string;
	readonly name: string;
	readonly attributes: SpanAttributes;
	readonly at: number;
	readonly elapsedMs: number;
	readonly outcome: "ok" | "error";
};
```

Referenced declarations: [`SpanAttributes`](../index.md#symbol-spanattributes).

## Symbol `SpanReporterOptions`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/reporter.ts#L16).

```ts
export interface SpanReporterOptions {
	/** A nonzero recording generation. Change it to discard delayed reports after clearing or disabling recording. */
	epoch(): number;
	/** Select and validate the attributes you intend to keep before persisting. */
	report(epoch: number, span: FinishedSpan): void;
	onError?(error: unknown): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `epoch` | [Source](../../../../../packages/telemetry/src/recorders/reporter.ts#L18) |
| `report` | [Source](../../../../../packages/telemetry/src/recorders/reporter.ts#L20) |
| `onError` | [Source](../../../../../packages/telemetry/src/recorders/reporter.ts#L21) |

Referenced declarations: [`FinishedSpan`](reporter.md#symbol-finishedspan).

## Symbol `createSpanReporter`

Kind: function.

[Source declaration](../../../../../packages/telemetry/src/recorders/reporter.ts#L30).

```ts
export declare function createSpanReporter(options: SpanReporterOptions): TelemetryContext & {
	readonly propagation: TelemetryPropagation;
};
```

Referenced declarations: [`SpanReporterOptions`](reporter.md#symbol-spanreporteroptions), [`TelemetryContext`](../index.md#symbol-telemetrycontext), [`TelemetryPropagation`](../index.md#symbol-telemetrypropagation).
