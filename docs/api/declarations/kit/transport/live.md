# packages/kit/src/transport/live.ts

[API index](../../../README.md)

Source: [`packages/kit/src/transport/live.ts`](../../../../../packages/kit/src/transport/live.ts).

## Symbol `LiveResource`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/transport/live.ts#L23).

```ts
export interface LiveResource<C extends ResourceContract> extends ResourceView<Static<C["view"]>> {
	change(input: Static<C["change"]>, signal?: AbortSignal): Promise<Static<C["result"]>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `change` | [Source](../../../../../packages/kit/src/transport/live.ts#L24) |

Referenced declarations: [`ResourceContract`](resources.md#symbol-resourcecontract), [`ResourceView`](../client/resource-view.md#symbol-resourceview).

## Symbol `LiveTransport`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/transport/live.ts#L18).

```ts
export interface LiveTransport<C extends ResourceContract> {
	read(after: string | undefined, signal: AbortSignal): Promise<unknown>;
	change(input: Static<C["change"]>, signal?: AbortSignal): Promise<unknown>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/kit/src/transport/live.ts#L19) |
| `change` | [Source](../../../../../packages/kit/src/transport/live.ts#L20) |

Referenced declarations: [`ResourceContract`](resources.md#symbol-resourcecontract).

## Symbol `createLivePublisher`

Kind: function.

[Source declaration](../../../../../packages/kit/src/transport/live.ts#L11).

```ts
export declare function createLivePublisher(options?: {
	entries?: number | undefined;
	bytes?: number | undefined;
}): LivePublisher;
```

Referenced declarations: [`LivePublisher`](frames.md#symbol-livepublisher).

## Symbol `httpLiveTransport`

Kind: function.

[Source declaration](../../../../../packages/kit/src/transport/live.ts#L74).

```ts
export declare function httpLiveTransport<C extends ResourceContract>(request: (path: string, init?: RequestInit) => Promise<unknown>, path: string): LiveTransport<C>;
```

Referenced declarations: [`LiveTransport`](live.md#symbol-livetransport), [`ResourceContract`](resources.md#symbol-resourcecontract).

## Symbol `openLiveResource`

Kind: function.

[Source declaration](../../../../../packages/kit/src/transport/live.ts#L28).

```ts
export declare function openLiveResource<C extends ResourceContract>(contract: C, transport: LiveTransport<C>, options?: ResourceViewOptions): LiveResource<C>;
```

Referenced declarations: [`LiveResource`](live.md#symbol-liveresource), [`LiveTransport`](live.md#symbol-livetransport), [`ResourceContract`](resources.md#symbol-resourcecontract), [`ResourceViewOptions`](../client/resource-view.md#symbol-resourceviewoptions).
