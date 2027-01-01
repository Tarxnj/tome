# packages/agent/src/store/record-validation.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/record-validation.ts`](../../../../../packages/agent/src/store/record-validation.ts).

## Symbol `captureSignalTargets`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L42).

```ts
export declare function captureSignalTargets(runId: string, targets: readonly SignalSubscription[], consumerKey?: string): SignalSubscription[];
```

Referenced declarations: [`SignalSubscription`](../../core/engine/durable-engine.md#symbol-signalsubscription).

## Symbol `captureStateOptions`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L24).

```ts
export declare function captureStateOptions(request: StateWriteOptions | undefined, mode: "write" | "memo"): StateWriteOptions;
```

Referenced declarations: [`StateWriteOptions`](conversation-store.md#symbol-statewriteoptions).

## Symbol `copyMetadata`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L114).

```ts
export declare function copyMetadata(input: unknown): JsonObject;
```

Referenced declarations: [`JsonObject`](../../kit/json.md#symbol-jsonobject).

## Symbol `parseActiveRun`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L73).

```ts
export declare function parseActiveRun(text: string): ActiveRunRecord;
```

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord).

## Symbol `parseUsage`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L90).

```ts
export declare function parseUsage(text: string): Usage;
```

Referenced declarations: [`Usage`](../../ai/message-types.md#symbol-usage).

## Symbol `readForkPolicy`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L122).

```ts
export declare function readForkPolicy(value: unknown): ForkStatePolicy;
```

Referenced declarations: [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy).

## Symbol `validateProgressAddress`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L57).

```ts
export declare function validateProgressAddress(runId: string, key?: string): void;
```

## Symbol `validateSignalAddress`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-validation.ts#L35).

```ts
export declare function validateSignalAddress(runId: string, signal: string, key: string): void;
```
