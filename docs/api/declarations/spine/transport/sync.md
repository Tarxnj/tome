# packages/spine/src/transport/sync.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/sync.ts`](../../../../../packages/spine/src/transport/sync.ts).

## Symbol `DeviceConnection`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/sync.ts#L6).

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
| `readyState` | [Source](../../../../../packages/spine/src/transport/sync.ts#L7) |
| `OPEN` | [Source](../../../../../packages/spine/src/transport/sync.ts#L8) |
| `bufferedAmount` | [Source](../../../../../packages/spine/src/transport/sync.ts#L9) |
| `on` | [Source](../../../../../packages/spine/src/transport/sync.ts#L10) |
| `once` | [Source](../../../../../packages/spine/src/transport/sync.ts#L12) |
| `ping` | [Source](../../../../../packages/spine/src/transport/sync.ts#L13) |
| `terminate` | [Source](../../../../../packages/spine/src/transport/sync.ts#L14) |
| `close` | [Source](../../../../../packages/spine/src/transport/sync.ts#L15) |
| `send` | [Source](../../../../../packages/spine/src/transport/sync.ts#L16) |

## Symbol `EventHub`

Kind: class.

[Source declaration](../../../../../packages/spine/src/transport/sync.ts#L20).

```ts
export declare class EventHub<Event> {
	observe(listener: (event: Event) => void): () => void;
	constructor();
	/** Check for abandoned peers without subscribing them to application events. */
	monitor(ws: DeviceConnection, options?: {
		heartbeat?: boolean;
	}): void;
	add(ws: DeviceConnection, options?: {
		sequenced?: boolean;
		heartbeat?: boolean;
	}): void;
	emit(event: Event): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `observe` | [Source](../../../../../packages/spine/src/transport/sync.ts#L22) |
| `constructor` | [Source](../../../../../packages/spine/src/transport/sync.ts#L33) |
| `monitor` | [Source](../../../../../packages/spine/src/transport/sync.ts#L76) |
| `add` | [Source](../../../../../packages/spine/src/transport/sync.ts#L79) |
| `emit` | [Source](../../../../../packages/spine/src/transport/sync.ts#L92) |
| `close` | [Source](../../../../../packages/spine/src/transport/sync.ts#L126) |

Referenced declarations: [`DeviceConnection`](sync.md#symbol-deviceconnection).
