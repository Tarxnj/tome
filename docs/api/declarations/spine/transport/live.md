# packages/spine/src/transport/live.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/live.ts`](../../../../../packages/spine/src/transport/live.ts).

## Symbol `LiveResource`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/live.ts#L22).

```ts
export interface LiveResource<C extends ResourceContract> extends ResourceView<Static<C["view"]>> {
	change(input: Static<C["change"]>): Promise<Static<C["result"]>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `change` | [Source](../../../../../packages/spine/src/transport/live.ts#L23) |

Referenced declarations: [`ResourceContract`](resources.md#symbol-resourcecontract), [`ResourceView`](../client/resource-view.md#symbol-resourceview).

## Symbol `LiveTransport`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/live.ts#L17).

```ts
export interface LiveTransport<C extends ResourceContract> {
	read(after: string | undefined, signal: AbortSignal): Promise<unknown>;
	change(input: Static<C["change"]>): Promise<unknown>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/spine/src/transport/live.ts#L18) |
| `change` | [Source](../../../../../packages/spine/src/transport/live.ts#L19) |

Referenced declarations: [`ResourceContract`](resources.md#symbol-resourcecontract).

## Symbol `createLivePublisher`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/live.ts#L10).

```ts
export declare function createLivePublisher(options?: {
	entries?: number | undefined;
	bytes?: number | undefined;
}): LivePublisher;
```

Referenced declarations: [`LivePublisher`](frames.md#symbol-livepublisher).

## Symbol `httpLiveTransport`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/live.ts#L71).

```ts
export declare function httpLiveTransport<C extends ResourceContract>(request: (path: string, init?: RequestInit) => Promise<unknown>, path: string): LiveTransport<C>;
```

Referenced declarations: [`LiveTransport`](live.md#symbol-livetransport), [`ResourceContract`](resources.md#symbol-resourcecontract).

## Symbol `openLiveResource`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/live.ts#L27).

```ts
export declare function openLiveResource<C extends ResourceContract>(contract: C, transport: LiveTransport<C>, options?: ResourceViewOptions): LiveResource<C>;
```

Referenced declarations: [`LiveResource`](live.md#symbol-liveresource), [`LiveTransport`](live.md#symbol-livetransport), [`ResourceContract`](resources.md#symbol-resourcecontract), [`ResourceViewOptions`](../client/resource-view.md#symbol-resourceviewoptions).
