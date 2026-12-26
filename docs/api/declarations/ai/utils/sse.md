# packages/ai/src/utils/sse.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/sse.ts`](../../../../../packages/ai/src/utils/sse.ts).

## Symbol `ServerSentEvent`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/sse.ts#L2).

```ts
export interface ServerSentEvent {
	event: string | null;
	data: string;
	raw: string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `event` | [Source](../../../../../packages/ai/src/utils/sse.ts#L3) |
| `data` | [Source](../../../../../packages/ai/src/utils/sse.ts#L4) |
| `raw` | [Source](../../../../../packages/ai/src/utils/sse.ts#L5) |

## Symbol `SseDecoder`

Kind: class.

[Source declaration](../../../../../packages/ai/src/utils/sse.ts#L9).

```ts
export declare class SseDecoder {
	push(bytes: Uint8Array): ServerSentEvent[];
	end(): ServerSentEvent[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `push` | [Source](../../../../../packages/ai/src/utils/sse.ts#L17) |
| `end` | [Source](../../../../../packages/ai/src/utils/sse.ts#L21) |

Referenced declarations: [`ServerSentEvent`](sse.md#symbol-serversentevent).

## Symbol `readSseFrames`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/sse.ts#L72).

```ts
export declare function readSseFrames(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<ServerSentEvent>;
```

Referenced declarations: [`ServerSentEvent`](sse.md#symbol-serversentevent).
