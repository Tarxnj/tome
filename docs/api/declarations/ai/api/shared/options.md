# packages/ai/src/api/shared/options.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/options.ts`](../../../../../../packages/ai/src/api/shared/options.ts).

## Symbol `AnthropicEffort`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L6).

```ts
export type AnthropicEffort = "low" | "medium" | "high" | "xhigh" | "max";
```

## Symbol `AnthropicMessagesSettings`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L8).

```ts
export interface AnthropicMessagesSettings {
	/** Preserve the application's exact tool names on OAuth requests when false. */
	claudeCodeToolNames?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `claudeCodeToolNames` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L10) |

## Symbol `AnthropicOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L12).

```ts
export interface AnthropicOptions extends StreamOptions, AnthropicMessagesSettings {
	thinkingEnabled?: boolean;
	thinkingBudgetTokens?: number;
	effort?: AnthropicEffort;
	thinkingDisplay?: AnthropicThinkingDisplay;
	interleavedThinking?: boolean;
	toolChoice?: "auto" | "any" | "none" | {
		type: "tool";
		name: string;
	};
	client?: Anthropic;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `thinkingEnabled` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L13) |
| `thinkingBudgetTokens` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L14) |
| `effort` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L15) |
| `thinkingDisplay` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L16) |
| `interleavedThinking` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L17) |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L18) |
| `client` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L19) |

Referenced declarations: [`AnthropicEffort`](options.md#symbol-anthropiceffort), [`AnthropicMessagesSettings`](options.md#symbol-anthropicmessagessettings), [`AnthropicThinkingDisplay`](options.md#symbol-anthropicthinkingdisplay), [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `AnthropicThinkingDisplay`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L7).

```ts
export type AnthropicThinkingDisplay = "summarized" | "omitted";
```

## Symbol `AzureEndpointOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L21).

```ts
export interface AzureEndpointOptions extends StreamOptions {
	azureApiVersion?: string;
	azureResourceName?: string;
	azureBaseUrl?: string;
	azureDeploymentName?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `azureApiVersion` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L22) |
| `azureResourceName` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L23) |
| `azureBaseUrl` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L24) |
| `azureDeploymentName` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L25) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `AzureOpenAIResponsesOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L27).

```ts
export interface AzureOpenAIResponsesOptions extends AzureEndpointOptions {
	reasoningEffort?: ThinkingLevel | "none";
	toolChoice?: ResponseCreateParamsStreaming["tool_choice"];
	reasoningSummary?: "auto" | "detailed" | "concise" | null;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `reasoningEffort` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L28) |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L29) |
| `reasoningSummary` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L30) |

Referenced declarations: [`AzureEndpointOptions`](options.md#symbol-azureendpointoptions), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `BedrockOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L33).

```ts
export interface BedrockOptions extends StreamOptions {
	region?: string;
	profile?: string;
	toolChoice?: "auto" | "any" | "none" | {
		type: "tool";
		name: string;
	};
	reasoning?: ThinkingLevel;
	thinkingBudgets?: ThinkingBudgets;
	interleavedThinking?: boolean;
	thinkingDisplay?: BedrockThinkingDisplay;
	requestMetadata?: Record<string, string>;
	bearerToken?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `region` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L34) |
| `profile` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L35) |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L36) |
| `reasoning` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L37) |
| `thinkingBudgets` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L38) |
| `interleavedThinking` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L39) |
| `thinkingDisplay` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L40) |
| `requestMetadata` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L41) |
| `bearerToken` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L42) |

Referenced declarations: [`BedrockThinkingDisplay`](options.md#symbol-bedrockthinkingdisplay), [`StreamOptions`](../../provider-options.md#symbol-streamoptions), [`ThinkingBudgets`](../../provider-options.md#symbol-thinkingbudgets), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `BedrockThinkingDisplay`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L32).

```ts
export type BedrockThinkingDisplay = "summarized" | "omitted";
```

## Symbol `GoogleApiThinkingLevel`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L44).

```ts
export type GoogleApiThinkingLevel = "THINKING_LEVEL_UNSPECIFIED" | "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" | "XHIGH";
```

## Symbol `GoogleInteractionsOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L50).

```ts
export interface GoogleInteractionsOptions extends StreamOptions {
	thinkingLevel?: ResolvedGoogleThinkingLevel;
	toolChoice?: "auto" | "none" | "any";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `thinkingLevel` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L51) |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L52) |

Referenced declarations: [`ResolvedGoogleThinkingLevel`](options.md#symbol-resolvedgooglethinkinglevel), [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `GoogleOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L46).

```ts
export interface GoogleOptions extends StreamOptions {
	toolChoice?: "auto" | "none" | "any";
	thinking?: {
		enabled: boolean;
		budgetTokens?: number;
		level?: GoogleApiThinkingLevel;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L47) |
| `thinking` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L48) |

Referenced declarations: [`GoogleApiThinkingLevel`](options.md#symbol-googleapithinkinglevel), [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `GoogleVertexOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L54).

```ts
export interface GoogleVertexOptions extends GoogleOptions {
	project?: string;
	location?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `project` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L55) |
| `location` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L56) |

Referenced declarations: [`GoogleOptions`](options.md#symbol-googleoptions).

## Symbol `MistralOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L58).

```ts
export interface MistralOptions extends StreamOptions {
	toolChoice?: "auto" | "none" | "any" | "required" | {
		type: "function";
		function: {
			name: string;
		};
	};
	promptMode?: "reasoning";
	reasoningEffort?: "none" | "low" | "medium" | "high" | "max";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L59) |
| `promptMode` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L60) |
| `reasoningEffort` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L61) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `OpenAICodexResponsesOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L63).

```ts
export interface OpenAICodexResponsesOptions extends StreamOptions {
	reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
	reasoningSummary?: "auto" | "concise" | "detailed" | "off" | "on" | null;
	serviceTier?: ResponseCreateParamsStreaming["service_tier"];
	textVerbosity?: "low" | "medium" | "high";
	toolChoice?: "auto" | "none" | "required";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `reasoningEffort` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L64) |
| `reasoningSummary` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L65) |
| `serviceTier` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L66) |
| `textVerbosity` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L67) |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L68) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `OpenAICompletionsOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L70).

```ts
export interface OpenAICompletionsOptions extends StreamOptions {
	toolChoice?: OpenAI.Chat.Completions.ChatCompletionToolChoiceOption;
	reasoningEffort?: "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
	thinkingBudgets?: ThinkingBudgets;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L71) |
| `reasoningEffort` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L72) |
| `thinkingBudgets` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L73) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions), [`ThinkingBudgets`](../../provider-options.md#symbol-thinkingbudgets).

## Symbol `OpenAIResponsesOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L75).

```ts
export interface OpenAIResponsesOptions extends StreamOptions {
	reasoningEffort?: ThinkingLevel | "none";
	reasoningSummary?: "auto" | "detailed" | "concise" | null;
	serviceTier?: ResponseCreateParamsStreaming["service_tier"];
	toolChoice?: ResponseCreateParamsStreaming["tool_choice"];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `reasoningEffort` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L76) |
| `reasoningSummary` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L77) |
| `serviceTier` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L78) |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L79) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `ResolvedGoogleThinkingLevel`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L45).

```ts
export type ResolvedGoogleThinkingLevel = Exclude<ThinkingLevel, "max">;
```

Referenced declarations: [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `TomeMessagesOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/options.ts#L81).

```ts
export interface TomeMessagesOptions extends StreamOptions {
	reasoning?: ThinkingLevel;
	toolChoice?: "auto" | "none" | "required" | {
		type: "function";
		function: {
			name: string;
		};
	};
	debug?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `reasoning` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L82) |
| `toolChoice` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L83) |
| `debug` | [Source](../../../../../../packages/ai/src/api/shared/options.ts#L84) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).
