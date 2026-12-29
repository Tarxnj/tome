# packages/ai/src/providers/faux.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/faux.ts`](../../../../../packages/ai/src/providers/faux.ts).

## Symbol `FauxContentBlock`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L43).

```ts
export type FauxContentBlock = TextContent | ThinkingContent | ToolCall;
```

Referenced declarations: [`TextContent`](../model-types.md#symbol-textcontent), [`ThinkingContent`](../model-types.md#symbol-thinkingcontent), [`ToolCall`](../message-types.md#symbol-toolcall).

## Symbol `FauxControls`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L97).

```ts
interface FauxControls {
	api: string;
	models: [Model<string>, ...Model<string>[]];
	getModel(): Model<string>;
	getModel(modelId: string): Model<string> | undefined;
	state: FauxProviderState;
	setResponses: (responses: FauxResponseStep[]) => void;
	appendResponses: (responses: FauxResponseStep[]) => void;
	getPendingResponseCount: () => number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../../packages/ai/src/providers/faux.ts#L98) |
| `models` | [Source](../../../../../packages/ai/src/providers/faux.ts#L99) |
| `getModel` | [Source](../../../../../packages/ai/src/providers/faux.ts#L100) |
| `getModel` | [Source](../../../../../packages/ai/src/providers/faux.ts#L101) |
| `state` | [Source](../../../../../packages/ai/src/providers/faux.ts#L102) |
| `setResponses` | [Source](../../../../../packages/ai/src/providers/faux.ts#L103) |
| `appendResponses` | [Source](../../../../../packages/ai/src/providers/faux.ts#L104) |
| `getPendingResponseCount` | [Source](../../../../../packages/ai/src/providers/faux.ts#L105) |

Referenced declarations: [`FauxProviderState`](faux.md#symbol-fauxproviderstate), [`FauxResponseStep`](faux.md#symbol-fauxresponsestep), [`Model`](../model-types.md#symbol-model).

## Symbol `FauxModelDefinition`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L31).

```ts
export interface FauxModelDefinition {
	rank?: number;
	label?: string;
	id: string;
	name?: string;
	reasoning?: boolean;
	input?: ("text" | "image")[];
	inputLimits?: Model<string>["inputLimits"];
	cost?: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
	};
	contextWindow?: number;
	maxTokens?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `rank` | [Source](../../../../../packages/ai/src/providers/faux.ts#L32) |
| `label` | [Source](../../../../../packages/ai/src/providers/faux.ts#L33) |
| `id` | [Source](../../../../../packages/ai/src/providers/faux.ts#L34) |
| `name` | [Source](../../../../../packages/ai/src/providers/faux.ts#L35) |
| `reasoning` | [Source](../../../../../packages/ai/src/providers/faux.ts#L36) |
| `input` | [Source](../../../../../packages/ai/src/providers/faux.ts#L37) |
| `inputLimits` | [Source](../../../../../packages/ai/src/providers/faux.ts#L38) |
| `cost` | [Source](../../../../../packages/ai/src/providers/faux.ts#L39) |
| `contextWindow` | [Source](../../../../../packages/ai/src/providers/faux.ts#L40) |
| `maxTokens` | [Source](../../../../../packages/ai/src/providers/faux.ts#L41) |

Referenced declarations: [`Model`](../model-types.md#symbol-model).

## Symbol `FauxProviderHandle`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L110).

```ts
export interface FauxProviderHandle extends FauxControls {
	provider: Provider;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `provider` | [Source](../../../../../packages/ai/src/providers/faux.ts#L111) |

Referenced declarations: [`FauxControls`](faux.md#symbol-fauxcontrols), [`Provider`](../model-registry.md#symbol-provider).

## Symbol `FauxProviderRegistration`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L107).

```ts
export interface FauxProviderRegistration extends FauxControls {
	unregister: () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `unregister` | [Source](../../../../../packages/ai/src/providers/faux.ts#L108) |

Referenced declarations: [`FauxControls`](faux.md#symbol-fauxcontrols).

## Symbol `FauxProviderState`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L77).

```ts
export interface FauxProviderState {
	callCount: number;
	deferredFetchCount: number;
	cancelledDeferred: DeferredHandle[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `callCount` | [Source](../../../../../packages/ai/src/providers/faux.ts#L78) |
| `deferredFetchCount` | [Source](../../../../../packages/ai/src/providers/faux.ts#L79) |
| `cancelledDeferred` | [Source](../../../../../packages/ai/src/providers/faux.ts#L80) |

Referenced declarations: [`DeferredHandle`](../message-types.md#symbol-deferredhandle).

## Symbol `FauxResponseFactory`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L82).

```ts
export type FauxResponseFactory = (context: TranscriptContext, options: SimpleStreamOptions | undefined, state: FauxProviderState, model: Model<string>) => AssistantMessage | Promise<AssistantMessage>;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage), [`FauxProviderState`](faux.md#symbol-fauxproviderstate), [`Model`](../model-types.md#symbol-model), [`SimpleStreamOptions`](../provider-options.md#symbol-simplestreamoptions), [`TranscriptContext`](../message-types.md#symbol-transcriptcontext).

## Symbol `FauxResponseStep`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L88).

```ts
export type FauxResponseStep = AssistantMessage | FauxResponseFactory;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage), [`FauxResponseFactory`](faux.md#symbol-fauxresponsefactory).

## Symbol `RegisterFauxProviderOptions`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L89).

```ts
export interface RegisterFauxProviderOptions {
	api?: string;
	provider?: string;
	models?: FauxModelDefinition[];
	deferred?: {
		pendingFetches?: number;
		pollAfterMs?: number;
	};
	tokensPerSecond?: number;
	tokenSize?: {
		min?: number;
		max?: number;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../../packages/ai/src/providers/faux.ts#L90) |
| `provider` | [Source](../../../../../packages/ai/src/providers/faux.ts#L91) |
| `models` | [Source](../../../../../packages/ai/src/providers/faux.ts#L92) |
| `deferred` | [Source](../../../../../packages/ai/src/providers/faux.ts#L93) |
| `tokensPerSecond` | [Source](../../../../../packages/ai/src/providers/faux.ts#L94) |
| `tokenSize` | [Source](../../../../../packages/ai/src/providers/faux.ts#L95) |

Referenced declarations: [`FauxModelDefinition`](faux.md#symbol-fauxmodeldefinition).

## Symbol `createFauxCore`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L284).

```ts
export declare function createFauxCore(options: RegisterFauxProviderOptions): {
	api: string;
	provider: string;
	models: [Model<string>, ...Model<string>[]];
	stream: StreamFunction<string, SimpleStreamOptions>;
	streamSimple: (model: Model<string>, context: TranscriptContext, settings?: SimpleStreamOptions) => AssistantMessageEventStream;
	fetchDeferred: (model: Model<string>, handle: DeferredHandle, settings?: DeferredFetchOptions) => AssistantMessageEventStream;
	cancelDeferred: (model: Model<string>, handle: DeferredHandle, settings?: DeferredCancelOptions) => Promise<void>;
	getModel: {
		(): Model<string>;
		(id: string): Model<string> | undefined;
	};
	state: FauxProviderState;
	setResponses(next: FauxResponseStep[]): void;
	appendResponses(next: FauxResponseStep[]): void;
	getPendingResponseCount(): number;
};
```

Referenced declarations: [`AssistantMessageEventStream`](../utils/event-stream.md#symbol-assistantmessageeventstream), [`DeferredCancelOptions`](../provider-options.md#symbol-deferredcanceloptions), [`DeferredFetchOptions`](../provider-options.md#symbol-deferredfetchoptions), [`DeferredHandle`](../message-types.md#symbol-deferredhandle), [`FauxProviderState`](faux.md#symbol-fauxproviderstate), [`FauxResponseStep`](faux.md#symbol-fauxresponsestep), [`Model`](../model-types.md#symbol-model), [`RegisterFauxProviderOptions`](faux.md#symbol-registerfauxprovideroptions), [`SimpleStreamOptions`](../provider-options.md#symbol-simplestreamoptions), [`StreamFunction`](../provider-options.md#symbol-streamfunction), [`TranscriptContext`](../message-types.md#symbol-transcriptcontext).

## Symbol `fauxAssistantMessage`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L53).

```ts
export declare function fauxAssistantMessage(content: string | FauxContentBlock | FauxContentBlock[], options?: {
	stopReason?: AssistantMessage["stopReason"];
	deferred?: DeferredHandle;
	errorMessage?: string;
	responseId?: string;
	timestamp?: number;
}): AssistantMessage;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage), [`DeferredHandle`](../message-types.md#symbol-deferredhandle), [`FauxContentBlock`](faux.md#symbol-fauxcontentblock).

## Symbol `fauxProvider`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L540).

```ts
export declare function fauxProvider(options?: RegisterFauxProviderOptions): FauxProviderHandle;
```

Referenced declarations: [`FauxProviderHandle`](faux.md#symbol-fauxproviderhandle), [`RegisterFauxProviderOptions`](faux.md#symbol-registerfauxprovideroptions).

## Symbol `fauxText`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L44).

```ts
export declare function fauxText(text: string): TextContent;
```

Referenced declarations: [`TextContent`](../model-types.md#symbol-textcontent).

## Symbol `fauxThinking`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L47).

```ts
export declare function fauxThinking(thinking: string): ThinkingContent;
```

Referenced declarations: [`ThinkingContent`](../model-types.md#symbol-thinkingcontent).

## Symbol `fauxToolCall`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/faux.ts#L50).

```ts
export declare function fauxToolCall(name: string, arguments_: ToolCall["arguments"], options?: {
	id?: string;
}): ToolCall;
```

Referenced declarations: [`ToolCall`](../message-types.md#symbol-toolcall).
