# packages/spine/src/objects/channel.ts

[API index](../../../README.md)

Source: [`packages/spine/src/objects/channel.ts`](../../../../../packages/spine/src/objects/channel.ts).

## Symbol `ObjectChannel`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/objects/channel.ts#L10).

```ts
export interface ObjectChannel {
	readonly signal: AbortSignal;
	send(frame: object): unknown;
	subscribe(listener: (frame: unknown) => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/spine/src/objects/channel.ts#L11) |
| `send` | [Source](../../../../../packages/spine/src/objects/channel.ts#L12) |
| `subscribe` | [Source](../../../../../packages/spine/src/objects/channel.ts#L13) |

## Symbol `connectObjects`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/channel.ts#L101).

```ts
export declare function connectObjects(channel: ObjectChannel): ObjectLink;
```

Referenced declarations: [`ObjectChannel`](channel.md#symbol-objectchannel), [`ObjectLink`](host.md#symbol-objectlink).

## Symbol `objectInbox`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/channel.ts#L130).

```ts
export declare function objectInbox(send: ObjectChannel["send"]): {
	signal: AbortSignal;
	send: (frame: object) => unknown;
	subscribe(listener: (frame: unknown) => void): () => void;
	receive(frame: unknown): void;
	close(): void;
};
```

Referenced declarations: [`ObjectChannel`](channel.md#symbol-objectchannel).

## Symbol `serveObjects`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/channel.ts#L74).

```ts
export declare function serveObjects(link: ObjectLink, channel: ObjectChannel): () => void;
```

Referenced declarations: [`ObjectChannel`](channel.md#symbol-objectchannel), [`ObjectLink`](host.md#symbol-objectlink).
