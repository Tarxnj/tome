# packages/ai/src/utils/event-stream.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/event-stream.ts`](../../../../../packages/ai/src/utils/event-stream.ts).

## Symbol `AssistantMessageEventStream`

Kind: class.

[Source declaration](../../../../../packages/ai/src/utils/event-stream.ts#L101).

```ts
export declare class AssistantMessageEventStream extends EventStream<AssistantMessageEvent, AssistantMessage> {
	constructor();
	push(event: AssistantMessageEvent): void;
	end(result?: AssistantMessage): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L104) |
| `push` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L114) |
| `end` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L119) |

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage), [`AssistantMessageEvent`](../message-types.md#symbol-assistantmessageevent), [`EventStream`](event-stream.md#symbol-eventstream).

## Symbol `EventStream`

Kind: class.

[Source declaration](../../../../../packages/ai/src/utils/event-stream.ts#L21).

```ts
export declare class EventStream<T, R = T> implements AsyncIterable<T> {
	protected done: boolean;
	constructor(isComplete: (event: T) => boolean, extractResult: (event: T) => R);
	push(event: T): void;
	end(result?: R): void;
	[Symbol.asyncIterator](): AsyncIterator<T>;
	result(): Promise<R>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `done` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L29) |
| `constructor` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L30) |
| `push` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L51) |
| `end` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L70) |
| `[Symbol.asyncIterator]` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L76) |
| `result` | [Source](../../../../../packages/ai/src/utils/event-stream.ts#L88) |

## Symbol `createAssistantMessageEventStream`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/event-stream.ts#L128).

```ts
export declare function createAssistantMessageEventStream(): AssistantMessageEventStream;
```

Referenced declarations: [`AssistantMessageEventStream`](event-stream.md#symbol-assistantmessageeventstream).
