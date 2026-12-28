# packages/spine/src/objects/socket.ts

[API index](../../../README.md)

Source: [`packages/spine/src/objects/socket.ts`](../../../../../packages/spine/src/objects/socket.ts).

## Symbol `ObjectSocket`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/objects/socket.ts#L5).

```ts
interface ObjectSocket {
	readonly readyState: number;
	readonly bufferedAmount: number;
	addEventListener(type: "message", listener: (message: {
		data: unknown;
	}) => void): void;
	addEventListener(type: "close" | "error", listener: () => void): void;
	removeEventListener(type: "message", listener: (message: {
		data: unknown;
	}) => void): void;
	removeEventListener(type: "close" | "error", listener: () => void): void;
	send(text: string): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `readyState` | [Source](../../../../../packages/spine/src/objects/socket.ts#L6) |
| `bufferedAmount` | [Source](../../../../../packages/spine/src/objects/socket.ts#L7) |
| `addEventListener` | [Source](../../../../../packages/spine/src/objects/socket.ts#L8) |
| `addEventListener` | [Source](../../../../../packages/spine/src/objects/socket.ts#L9) |
| `removeEventListener` | [Source](../../../../../packages/spine/src/objects/socket.ts#L10) |
| `removeEventListener` | [Source](../../../../../packages/spine/src/objects/socket.ts#L11) |
| `send` | [Source](../../../../../packages/spine/src/objects/socket.ts#L12) |
| `close` | [Source](../../../../../packages/spine/src/objects/socket.ts#L13) |

## Symbol `socketChannel`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/socket.ts#L17).

```ts
export declare function socketChannel(socket: ObjectSocket, { maxBytes, heartbeat }?: {
	heartbeat?: boolean | undefined;
	maxBytes?: number | undefined;
}): ObjectChannel;
```

Referenced declarations: [`ObjectChannel`](channel.md#symbol-objectchannel), [`ObjectSocket`](socket.md#symbol-objectsocket).
