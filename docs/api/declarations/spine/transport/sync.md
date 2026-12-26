# packages/spine/src/transport/sync.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/sync.ts`](../../../../../packages/spine/src/transport/sync.ts).

## Symbol `DeviceConnection`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/sync.ts#L5).

```ts
export interface DeviceConnection {
	readonly readyState: number;
	readonly OPEN: number;
	readonly bufferedAmount: number;
	on(event: "error" | "close", listener: () => void): unknown;
	/** When supported, a ping must receive a pong by the next heartbeat. */
	once?(event: "pong", listener: () => void): unknown;
	ping(): void;
	terminate(): void;
	close(): void;
	send(payload: string): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `readyState` | [Source](../../../../../packages/spine/src/transport/sync.ts#L6) |
| `OPEN` | [Source](../../../../../packages/spine/src/transport/sync.ts#L7) |
| `bufferedAmount` | [Source](../../../../../packages/spine/src/transport/sync.ts#L8) |
| `on` | [Source](../../../../../packages/spine/src/transport/sync.ts#L9) |
| `once` | [Source](../../../../../packages/spine/src/transport/sync.ts#L11) |
| `ping` | [Source](../../../../../packages/spine/src/transport/sync.ts#L12) |
| `terminate` | [Source](../../../../../packages/spine/src/transport/sync.ts#L13) |
| `close` | [Source](../../../../../packages/spine/src/transport/sync.ts#L14) |
| `send` | [Source](../../../../../packages/spine/src/transport/sync.ts#L15) |

## Symbol `EventHub`

Kind: class.

[Source declaration](../../../../../packages/spine/src/transport/sync.ts#L19).

```ts
export declare class EventHub<Event> {
	observe(listener: (event: Event) => void): () => void;
	constructor();
	add(ws: DeviceConnection, options?: {
		sequenced?: boolean;
	}): void;
	emit(event: Event): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `observe` | [Source](../../../../../packages/spine/src/transport/sync.ts#L21) |
| `constructor` | [Source](../../../../../packages/spine/src/transport/sync.ts#L29) |
| `add` | [Source](../../../../../packages/spine/src/transport/sync.ts#L54) |
| `emit` | [Source](../../../../../packages/spine/src/transport/sync.ts#L63) |
| `close` | [Source](../../../../../packages/spine/src/transport/sync.ts#L98) |

Referenced declarations: [`DeviceConnection`](sync.md#symbol-deviceconnection).
