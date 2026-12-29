# packages/kit/src/objects/socket.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/socket.ts`](../../../../../packages/kit/src/objects/socket.ts).

## Symbol `ObjectSocket`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/socket.ts#L5).

```ts
export interface ObjectSocket {
	readonly readyState: number;
	readonly bufferedAmount: number;
	binaryType?: string;
	addEventListener(type: "message", listener: (message: {
		data: unknown;
	}) => void): void;
	addEventListener(type: "close" | "error", listener: () => void): void;
	removeEventListener(type: "message", listener: (message: {
		data: unknown;
	}) => void): void;
	removeEventListener(type: "close" | "error", listener: () => void): void;
	send(data: string | Uint8Array<ArrayBuffer>): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `readyState` | [Source](../../../../../packages/kit/src/objects/socket.ts#L6) |
| `bufferedAmount` | [Source](../../../../../packages/kit/src/objects/socket.ts#L7) |
| `binaryType` | [Source](../../../../../packages/kit/src/objects/socket.ts#L8) |
| `addEventListener` | [Source](../../../../../packages/kit/src/objects/socket.ts#L9) |
| `addEventListener` | [Source](../../../../../packages/kit/src/objects/socket.ts#L10) |
| `removeEventListener` | [Source](../../../../../packages/kit/src/objects/socket.ts#L11) |
| `removeEventListener` | [Source](../../../../../packages/kit/src/objects/socket.ts#L12) |
| `send` | [Source](../../../../../packages/kit/src/objects/socket.ts#L13) |
| `close` | [Source](../../../../../packages/kit/src/objects/socket.ts#L14) |

## Symbol `ObjectSocketOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/socket.ts#L17).

```ts
export interface ObjectSocketOptions {
	/** Upper bound for a whole encoded frame and the number of bytes pending on the socket. Default 4 MiB. */
	maxBytes?: number;
	/** Accept heartbeat frames on a connection monitored by the host. */
	heartbeat?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `maxBytes` | [Source](../../../../../packages/kit/src/objects/socket.ts#L19) |
| `heartbeat` | [Source](../../../../../packages/kit/src/objects/socket.ts#L21) |

## Symbol `socketChannel`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/socket.ts#L30).

```ts
export declare function socketChannel(socket: ObjectSocket, options?: ObjectSocketOptions): ObjectChannel;
```

Referenced declarations: [`ObjectChannel`](channel.md#symbol-objectchannel), [`ObjectSocket`](socket.md#symbol-objectsocket), [`ObjectSocketOptions`](socket.md#symbol-objectsocketoptions).
