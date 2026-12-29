# packages/ai/src/prompt-cache-warmer.ts

[API index](../../README.md)

Source: [`packages/ai/src/prompt-cache-warmer.ts`](../../../../packages/ai/src/prompt-cache-warmer.ts).

## Symbol `PromptCacheWarmRequest`

Kind: interface.

[Source declaration](../../../../packages/ai/src/prompt-cache-warmer.ts#L14).

```ts
export interface PromptCacheWarmRequest {
	readonly model: Model<Api>;
	readonly context: Context;
	readonly options?: SimpleStreamOptions;
	readonly promptTokens: number;
	/** Epoch milliseconds when the original request started. Defaults to the time of start(). */
	readonly requestedAt?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `model` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L15) |
| `context` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L16) |
| `options` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L17) |
| `promptTokens` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L18) |
| `requestedAt` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L20) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Context`](message-types.md#symbol-context), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).

## Symbol `PromptCacheWarmer`

Kind: class.

[Source declaration](../../../../packages/ai/src/prompt-cache-warmer.ts#L79).

```ts
export declare class PromptCacheWarmer {
	constructor(options: PromptCacheWarmerOptions);
	setEnabled(enabled: boolean): void;
	/** Replace a previous snapshot. Returns false when no permitted refresh can fit within its lifetime. */
	start(input: PromptCacheWarmRequest, phase?: CacheWarmingPhase): boolean;
	/** Switch to the idle cost and lifetime limits. Actual prompt usage can replace the initial estimate. */
	idle(promptTokens?: number): void;
	/** Invalidate the snapshot and cancel an outstanding refresh. A later start may create a new snapshot. */
	cancel(): void;
	/** Stop permanently and wait until usage callbacks for requests already sent have settled. */
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L90) |
| `setEnabled` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L97) |
| `start` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L103) |
| `idle` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L151) |
| `cancel` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L163) |
| `close` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L183) |

Referenced declarations: [`CacheWarmingPhase`](cache-warming.md#symbol-cachewarmingphase), [`PromptCacheWarmRequest`](prompt-cache-warmer.md#symbol-promptcachewarmrequest), [`PromptCacheWarmerOptions`](prompt-cache-warmer.md#symbol-promptcachewarmeroptions).

## Symbol `PromptCacheWarmerOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/prompt-cache-warmer.ts#L23).

```ts
export interface PromptCacheWarmerOptions {
	/** Defaults to false. Warming sends additional provider requests which can incur charges. */
	readonly enabled?: boolean;
	/** Send a model request without invoking tools or writing conversation entries. Honor its abort signal. */
	readonly request: (model: Model<Api>, context: Context, options: SimpleStreamOptions) => Promise<AssistantMessage>;
	/** Includes usage from errors and canceled requests. Account for it without appending a message. */
	readonly onUsage?: (model: Model<Api>, usage: Usage) => void | Promise<void>;
	/** Ask the host to retain this session for idle work. Zero releases the hold. */
	readonly onIdleUntil?: (deadline: number) => void;
	readonly onError?: (error: unknown) => void;
	readonly signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `enabled` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L25) |
| `request` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L27) |
| `onUsage` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L29) |
| `onIdleUntil` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L31) |
| `onError` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L32) |
| `signal` | [Source](../../../../packages/ai/src/prompt-cache-warmer.ts#L33) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessage`](message-types.md#symbol-assistantmessage), [`Context`](message-types.md#symbol-context), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions), [`Usage`](message-types.md#symbol-usage).

## Symbol `supportsPromptCacheWarming`

Kind: function.

[Source declaration](../../../../packages/ai/src/prompt-cache-warmer.ts#L60).

```ts
export declare function supportsPromptCacheWarming(model: Model<Api>, options?: SimpleStreamOptions): boolean;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).
