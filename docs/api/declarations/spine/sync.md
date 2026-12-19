# packages/spine/src/sync.ts

[API index](../../README.md)

Source: [`packages/spine/src/sync.ts`](../../../../packages/spine/src/sync.ts).

## Symbol `DeviceConnection`

Kind: interface.

[Source declaration](../../../../packages/spine/src/sync.ts#L2).

```ts
export interface DeviceConnection {
	readonly readyState: number;
	readonly OPEN: number;
	readonly bufferedAmount: number;
	on(event: "error" | "close", listener: () => void): unknown;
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
| `readyState` | [Source](../../../../packages/spine/src/sync.ts#L3) |
| `OPEN` | [Source](../../../../packages/spine/src/sync.ts#L4) |
| `bufferedAmount` | [Source](../../../../packages/spine/src/sync.ts#L5) |
| `on` | [Source](../../../../packages/spine/src/sync.ts#L6) |
| `ping` | [Source](../../../../packages/spine/src/sync.ts#L7) |
| `terminate` | [Source](../../../../packages/spine/src/sync.ts#L8) |
| `close` | [Source](../../../../packages/spine/src/sync.ts#L9) |
| `send` | [Source](../../../../packages/spine/src/sync.ts#L10) |

## Symbol `EventHub`

Kind: class.

[Source declaration](../../../../packages/spine/src/sync.ts#L14).

```ts
export declare class EventHub<Event> {
	observe(listener: (event: Event) => void): () => void;
	constructor();
	add(ws: DeviceConnection): void;
	emit(event: Event): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `observe` | [Source](../../../../packages/spine/src/sync.ts#L16) |
| `constructor` | [Source](../../../../packages/spine/src/sync.ts#L27) |
| `add` | [Source](../../../../packages/spine/src/sync.ts#L42) |
| `emit` | [Source](../../../../packages/spine/src/sync.ts#L49) |
| `close` | [Source](../../../../packages/spine/src/sync.ts#L70) |

Referenced declarations: [`DeviceConnection`](sync.md#symbol-deviceconnection).
