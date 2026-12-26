# packages/ai/src/api/openai/codex-websocket.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/openai/codex-websocket.ts`](../../../../../../packages/ai/src/api/openai/codex-websocket.ts).

## Symbol `OpenAICodexWebSocketDebugStats`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L28).

```ts
export interface OpenAICodexWebSocketDebugStats {
	requests: number;
	connectionsCreated: number;
	connectionsReused: number;
	cachedContextRequests: number;
	storeTrueRequests: number;
	fullContextRequests: number;
	deltaRequests: number;
	lastInputItems: number;
	lastDeltaInputItems?: number;
	lastPreviousResponseId?: string;
	websocketFailures: number;
	sseFallbacks: number;
	websocketFallbackActive?: boolean;
	lastWebSocketError?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `requests` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L29) |
| `connectionsCreated` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L30) |
| `connectionsReused` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L31) |
| `cachedContextRequests` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L32) |
| `storeTrueRequests` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L33) |
| `fullContextRequests` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L34) |
| `deltaRequests` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L35) |
| `lastInputItems` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L36) |
| `lastDeltaInputItems` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L37) |
| `lastPreviousResponseId` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L38) |
| `websocketFailures` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L39) |
| `sseFallbacks` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L40) |
| `websocketFallbackActive` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L41) |
| `lastWebSocketError` | [Source](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L42) |

## Symbol `closeOpenAICodexWebSocketSessions`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L88).

```ts
export declare function closeOpenAICodexWebSocketSessions(session?: string): void;
```

## Symbol `getOpenAICodexWebSocketDebugStats`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L68).

```ts
export declare function getOpenAICodexWebSocketDebugStats(session: string): OpenAICodexWebSocketDebugStats | undefined;
```

Referenced declarations: [`OpenAICodexWebSocketDebugStats`](codex-websocket.md#symbol-openaicodexwebsocketdebugstats).

## Symbol `resetOpenAICodexWebSocketDebugStats`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/codex-websocket.ts#L72).

```ts
export declare function resetOpenAICodexWebSocketDebugStats(session?: string): void;
```
