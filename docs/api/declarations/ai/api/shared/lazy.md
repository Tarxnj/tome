# packages/ai/src/api/shared/lazy.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/lazy.ts`](../../../../../../packages/ai/src/api/shared/lazy.ts).

## Symbol `LazyApiCapabilities`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/lazy.ts#L67).

```ts
export interface LazyApiCapabilities {
	fetchDeferred?: boolean;
	cancelDeferred?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `fetchDeferred` | [Source](../../../../../../packages/ai/src/api/shared/lazy.ts#L68) |
| `cancelDeferred` | [Source](../../../../../../packages/ai/src/api/shared/lazy.ts#L69) |

## Symbol `LazyStreamObserver`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/lazy.ts#L7).

```ts
export interface LazyStreamObserver {
	onEvent?(event: AssistantMessageEvent): void;
	onResult?(result: AssistantMessage | undefined): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onEvent` | [Source](../../../../../../packages/ai/src/api/shared/lazy.ts#L8) |
| `onResult` | [Source](../../../../../../packages/ai/src/api/shared/lazy.ts#L9) |

Referenced declarations: [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`AssistantMessageEvent`](../../message-types.md#symbol-assistantmessageevent).

## Symbol `lazyApi`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/lazy.ts#L71).

```ts
export declare function lazyApi(load: () => Promise<ProviderStreams>, capabilities?: LazyApiCapabilities): ProviderStreams;
```

Referenced declarations: [`LazyApiCapabilities`](lazy.md#symbol-lazyapicapabilities), [`ProviderStreams`](../../provider-options.md#symbol-providerstreams).

## Symbol `lazyStream`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/lazy.ts#L11).

```ts
export declare function lazyStream(model: Model<Api>, setup: () => Promise<AsyncIterable<AssistantMessageEvent>>, observer?: LazyStreamObserver, signal?: AbortSignal): AssistantMessageEventStream;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AssistantMessageEvent`](../../message-types.md#symbol-assistantmessageevent), [`AssistantMessageEventStream`](../../utils/event-stream.md#symbol-assistantmessageeventstream), [`LazyStreamObserver`](lazy.md#symbol-lazystreamobserver), [`Model`](../../model-types.md#symbol-model).
