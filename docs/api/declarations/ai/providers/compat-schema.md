# packages/ai/src/providers/compat-schema.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/compat-schema.ts`](../../../../../packages/ai/src/providers/compat-schema.ts).

## Symbol `AnthropicAllowedFallbackModel`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L419).

```ts
export interface AnthropicAllowedFallbackModel extends Static<typeof AnthropicAllowedFallbackModelSchema> {
}
```

Referenced declarations: [`AnthropicAllowedFallbackModelSchema`](compat-schema.md#symbol-anthropicallowedfallbackmodelschema).

## Symbol `AnthropicAllowedFallbackModelSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L107).

```ts
declare const AnthropicAllowedFallbackModelSchema: Type.TObject<{
	provider: Type.TString;
	model: Type.TString;
	cost: Type.TObject<{
		input: Type.TNumber;
		output: Type.TNumber;
		cacheRead: Type.TNumber;
		cacheWrite: Type.TNumber;
		imageOutput: Type.TOptional<Type.TNumber>;
		tiers: Type.TOptional<Type.TArray<Type.TObject<{
			input: Type.TNumber;
			output: Type.TNumber;
			cacheRead: Type.TNumber;
			cacheWrite: Type.TNumber;
			inputTokensAbove: Type.TNumber;
		}>>>;
	}>;
}>;
```

## Symbol `AnthropicMessagesCompat`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L422).

```ts
export interface AnthropicMessagesCompat extends Static<typeof AnthropicMessagesCompatSchema> {
}
```

Referenced declarations: [`AnthropicMessagesCompatSchema`](compat-schema.md#symbol-anthropicmessagescompatschema).

## Symbol `AnthropicMessagesCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L266).

```ts
declare const AnthropicMessagesCompatSchema: Type.TObject<{
	supportsEagerToolInputStreaming: Type.TOptional<Type.TBoolean>;
	supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
	sendSessionAffinityHeaders: Type.TOptional<Type.TBoolean>;
	sessionAffinityFormat: Type.TOptional<Type.TLiteral<"openrouter">>;
	supportsCacheControlOnTools: Type.TOptional<Type.TBoolean>;
	supportsTemperature: Type.TOptional<Type.TBoolean>;
	forceAdaptiveThinking: Type.TOptional<Type.TBoolean>;
	allowEmptySignature: Type.TOptional<Type.TBoolean>;
	supportsMessageThreads: Type.TOptional<Type.TBoolean>;
	supportsStrictTools: Type.TOptional<Type.TBoolean>;
	supportsMidConvoEffort: Type.TOptional<Type.TBoolean>;
	supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
	supportsMidConvoToolChanges: Type.TOptional<Type.TBoolean>;
	allowedFallbackModels: Type.TOptional<Type.TArray<Type.TObject<{
		provider: Type.TString;
		model: Type.TString;
		cost: Type.TObject<{
			input: Type.TNumber;
			output: Type.TNumber;
			cacheRead: Type.TNumber;
			cacheWrite: Type.TNumber;
			imageOutput: Type.TOptional<Type.TNumber>;
			tiers: Type.TOptional<Type.TArray<Type.TObject<{
				input: Type.TNumber;
				output: Type.TNumber;
				cacheRead: Type.TNumber;
				cacheWrite: Type.TNumber;
				inputTokensAbove: Type.TNumber;
			}>>>;
		}>;
	}>>>;
}>;
```

## Symbol `BedrockCompat`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L423).

```ts
export interface BedrockCompat extends Static<typeof BedrockCompatSchema> {
}
```

Referenced declarations: [`BedrockCompatSchema`](compat-schema.md#symbol-bedrockcompatschema).

## Symbol `BedrockCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L326).

```ts
declare const BedrockCompatSchema: Type.TObject<{
	supportsStrictMode: Type.TOptional<Type.TBoolean>;
	supportsReasoningReplay: Type.TOptional<Type.TBoolean>;
}>;
```

## Symbol `ChatTemplateKwargValue`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L413).

```ts
export type ChatTemplateKwargValue = Static<typeof ChatTemplateKwargValueSchema>;
```

Referenced declarations: [`ChatTemplateKwargValueSchema`](compat-schema.md#symbol-chattemplatekwargvalueschema).

## Symbol `ChatTemplateKwargValueSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L15).

```ts
declare const ChatTemplateKwargValueSchema: Type.TUnion<[Type.TString, Type.TNumber, Type.TBoolean, Type.TNull, Type.TObject<{
	$var: Type.TUnion<[Type.TLiteral<"thinking.enabled">, Type.TLiteral<"thinking.effort">, Type.TLiteral<"thinking.budget">]>;
	omitWhenOff: Type.TOptional<Type.TBoolean>;
}>]>;
```

## Symbol `CompatSchemasByApi`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L368).

<details>
<summary>Declaration</summary>

```ts
declare const CompatSchemasByApi: {
	readonly "openai-completions": Type.TObject<{
		supportsStore: Type.TOptional<Type.TBoolean>;
		supportsDeveloperRole: Type.TOptional<Type.TBoolean>;
		supportsReasoningEffort: Type.TOptional<Type.TBoolean>;
		supportsUsageInStreaming: Type.TOptional<Type.TBoolean>;
		supportsFinishReason: Type.TOptional<Type.TBoolean>;
		maxTokensField: Type.TOptional<Type.TUnion<[Type.TLiteral<"max_completion_tokens">, Type.TLiteral<"max_tokens">]>>;
		requiresToolResultName: Type.TOptional<Type.TBoolean>;
		requiresNonNullAssistantContent: Type.TOptional<Type.TBoolean>;
		requiresToolsWithToolHistory: Type.TOptional<Type.TBoolean>;
		promptCacheKeyMode: Type.TOptional<Type.TUnion<[Type.TLiteral<"auto">, Type.TLiteral<"enabled">, Type.TLiteral<"disabled">]>>;
		requiresAssistantAfterToolResult: Type.TOptional<Type.TBoolean>;
		requiresThinkingAsText: Type.TOptional<Type.TBoolean>;
		requiresReasoningContentOnAssistantMessages: Type.TOptional<Type.TBoolean>;
		thinkingFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openrouter">, Type.TLiteral<"deepseek">, Type.TLiteral<"ant-ling">, Type.TLiteral<"together">, Type.TLiteral<"baseten">, Type.TLiteral<"zai">, Type.TLiteral<"qwen">, Type.TLiteral<"chat-template">, Type.TLiteral<"qwen-chat-template">, Type.TLiteral<"string-thinking">]>>;
		chatTemplateKwargs: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TUnion<[Type.TString, Type.TNumber, Type.TBoolean, Type.TNull, Type.TObject<{
			$var: Type.TUnion<[Type.TLiteral<"thinking.enabled">, Type.TLiteral<"thinking.effort">, Type.TLiteral<"thinking.budget">]>;
			omitWhenOff: Type.TOptional<Type.TBoolean>;
		}>]>>>;
		chatTemplateArgs: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TUnion<[Type.TString, Type.TNumber, Type.TBoolean, Type.TNull, Type.TObject<{
			$var: Type.TUnion<[Type.TLiteral<"thinking.enabled">, Type.TLiteral<"thinking.effort">, Type.TLiteral<"thinking.budget">]>;
			omitWhenOff: Type.TOptional<Type.TBoolean>;
		}>]>>>;
		openRouterRouting: Type.TOptional<Type.TObject<{
			allow_fallbacks: Type.TOptional<Type.TBoolean>;
			require_parameters: Type.TOptional<Type.TBoolean>;
			data_collection: Type.TOptional<Type.TUnion<[Type.TLiteral<"deny">, Type.TLiteral<"allow">]>>;
			zdr: Type.TOptional<Type.TBoolean>;
			enforce_distillable_text: Type.TOptional<Type.TBoolean>;
			order: Type.TOptional<Type.TArray<Type.TString>>;
			only: Type.TOptional<Type.TArray<Type.TString>>;
			ignore: Type.TOptional<Type.TArray<Type.TString>>;
			quantizations: Type.TOptional<Type.TArray<Type.TString>>;
			sort: Type.TOptional<Type.TUnion<[Type.TString, Type.TObject<{
				by: Type.TOptional<Type.TString>;
				partition: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
			}>]>>;
			max_price: Type.TOptional<Type.TObject<{
				prompt: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
				completion: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
				image: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
				audio: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
				request: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			}>>;
			preferred_min_throughput: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
				p50: Type.TOptional<Type.TNumber>;
				p75: Type.TOptional<Type.TNumber>;
				p90: Type.TOptional<Type.TNumber>;
				p99: Type.TOptional<Type.TNumber>;
			}>]>>;
			preferred_max_latency: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
				p50: Type.TOptional<Type.TNumber>;
				p75: Type.TOptional<Type.TNumber>;
				p90: Type.TOptional<Type.TNumber>;
				p99: Type.TOptional<Type.TNumber>;
			}>]>>;
		}>>;
		vercelGatewayRouting: Type.TOptional<Type.TObject<{
			only: Type.TOptional<Type.TArray<Type.TString>>;
			order: Type.TOptional<Type.TArray<Type.TString>>;
		}>>;
		zaiToolStream: Type.TOptional<Type.TBoolean>;
		thinkingTokenBudgetField: Type.TOptional<Type.TUnion<[Type.TLiteral<"thinking_token_budget">, Type.TLiteral<"thinking_budget">, Type.TLiteral<"thinking_budget_tokens">]>>;
		supportsThinkingTokenBudget: Type.TOptional<Type.TBoolean>;
		supportsOpenAIGrammarTools: Type.TOptional<Type.TBoolean>;
		supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
		supportsMidConvoToolAdditions: Type.TOptional<Type.TBoolean>;
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
		cacheControlFormat: Type.TOptional<Type.TLiteral<"anthropic">>;
		sendSessionAffinityHeaders: Type.TOptional<Type.TBoolean>;
		sessionAffinityFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>>;
		supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
		vllmPriority: Type.TOptional<Type.TNumber>;
	}>;
	readonly "openai-responses": Type.TObject<{
		promptCacheKeyMode: Type.TOptional<Type.TUnion<[Type.TLiteral<"auto">, Type.TLiteral<"enabled">, Type.TLiteral<"disabled">]>>;
		supportsDeveloperRole: Type.TOptional<Type.TBoolean>;
		supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
		sessionAffinityFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>>;
		supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
		supportsOpenAIGrammarTools: Type.TOptional<Type.TBoolean>;
		supportsAdditionalTools: Type.TOptional<Type.TBoolean>;
		supportsToolSearch: Type.TOptional<Type.TBoolean>;
		supportsExplicitPromptCacheMode: Type.TOptional<Type.TBoolean>;
		supportsMidConvoEffort: Type.TOptional<Type.TBoolean>;
		supportsMaxOutputTokens: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "azure-openai-responses": Type.TObject<{
		promptCacheKeyMode: Type.TOptional<Type.TUnion<[Type.TLiteral<"auto">, Type.TLiteral<"enabled">, Type.TLiteral<"disabled">]>>;
		supportsDeveloperRole: Type.TOptional<Type.TBoolean>;
		supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
		sessionAffinityFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>>;
		supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
		supportsOpenAIGrammarTools: Type.TOptional<Type.TBoolean>;
		supportsAdditionalTools: Type.TOptional<Type.TBoolean>;
		supportsToolSearch: Type.TOptional<Type.TBoolean>;
		supportsExplicitPromptCacheMode: Type.TOptional<Type.TBoolean>;
		supportsMidConvoEffort: Type.TOptional<Type.TBoolean>;
		supportsMaxOutputTokens: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "openai-codex-responses": Type.TObject<{
		promptCacheKeyMode: Type.TOptional<Type.TUnion<[Type.TLiteral<"auto">, Type.TLiteral<"enabled">, Type.TLiteral<"disabled">]>>;
		supportsDeveloperRole: Type.TOptional<Type.TBoolean>;
		supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
		sessionAffinityFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>>;
		supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
		supportsOpenAIGrammarTools: Type.TOptional<Type.TBoolean>;
		supportsAdditionalTools: Type.TOptional<Type.TBoolean>;
		supportsToolSearch: Type.TOptional<Type.TBoolean>;
		supportsExplicitPromptCacheMode: Type.TOptional<Type.TBoolean>;
		supportsMidConvoEffort: Type.TOptional<Type.TBoolean>;
		supportsMaxOutputTokens: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "anthropic-messages": Type.TObject<{
		supportsEagerToolInputStreaming: Type.TOptional<Type.TBoolean>;
		supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
		sendSessionAffinityHeaders: Type.TOptional<Type.TBoolean>;
		sessionAffinityFormat: Type.TOptional<Type.TLiteral<"openrouter">>;
		supportsCacheControlOnTools: Type.TOptional<Type.TBoolean>;
		supportsTemperature: Type.TOptional<Type.TBoolean>;
		forceAdaptiveThinking: Type.TOptional<Type.TBoolean>;
		allowEmptySignature: Type.TOptional<Type.TBoolean>;
		supportsMessageThreads: Type.TOptional<Type.TBoolean>;
		supportsStrictTools: Type.TOptional<Type.TBoolean>;
		supportsMidConvoEffort: Type.TOptional<Type.TBoolean>;
		supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
		supportsMidConvoToolChanges: Type.TOptional<Type.TBoolean>;
		allowedFallbackModels: Type.TOptional<Type.TArray<Type.TObject<{
			provider: Type.TString;
			model: Type.TString;
			cost: Type.TObject<{
				input: Type.TNumber;
				output: Type.TNumber;
				cacheRead: Type.TNumber;
				cacheWrite: Type.TNumber;
				imageOutput: Type.TOptional<Type.TNumber>;
				tiers: Type.TOptional<Type.TArray<Type.TObject<{
					input: Type.TNumber;
					output: Type.TNumber;
					cacheRead: Type.TNumber;
					cacheWrite: Type.TNumber;
					inputTokensAbove: Type.TNumber;
				}>>>;
			}>;
		}>>>;
	}>;
	readonly "bedrock-converse-stream": Type.TObject<{
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
		supportsReasoningReplay: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "mistral-conversations": Type.TObject<{
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
		supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "google-generative-ai": Type.TObject<{
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "google-vertex": Type.TObject<{
		supportsStrictMode: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "typesafe-system-one": Type.TObject<{
		imageInput: Type.TOptional<Type.TUnion<[Type.TLiteral<"assets">, Type.TLiteral<"images">, Type.TLiteral<"state-image-urls">]>>;
		sendImageOptInHeader: Type.TOptional<Type.TBoolean>;
	}>;
	readonly "cloudflare-workers-ai-system-one": Type.TObject<{
		imageInput: Type.TOptional<Type.TUnion<[Type.TLiteral<"assets">, Type.TLiteral<"images">, Type.TLiteral<"state-image-urls">]>>;
		sendImageOptInHeader: Type.TOptional<Type.TBoolean>;
	}>;
};
```

</details>

## Symbol `GoogleCompat`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L425).

```ts
export interface GoogleCompat extends Static<typeof GoogleCompatSchema> {
}
```

Referenced declarations: [`GoogleCompatSchema`](compat-schema.md#symbol-googlecompatschema).

## Symbol `GoogleCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L349).

```ts
declare const GoogleCompatSchema: Type.TObject<{
	supportsStrictMode: Type.TOptional<Type.TBoolean>;
}>;
```

## Symbol `MistralConversationsCompat`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L424).

```ts
export interface MistralConversationsCompat extends Static<typeof MistralConversationsCompatSchema> {
}
```

Referenced declarations: [`MistralConversationsCompatSchema`](compat-schema.md#symbol-mistralconversationscompatschema).

## Symbol `MistralConversationsCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L336).

```ts
declare const MistralConversationsCompatSchema: Type.TObject<{
	supportsStrictMode: Type.TOptional<Type.TBoolean>;
	supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
}>;
```

## Symbol `OpenAICompletionsCompat`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L420).

```ts
export interface OpenAICompletionsCompat extends Static<typeof OpenAICompletionsCompatSchema> {
}
```

Referenced declarations: [`OpenAICompletionsCompatSchema`](compat-schema.md#symbol-openaicompletionscompatschema).

## Symbol `OpenAICompletionsCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L124).

<details>
<summary>Declaration</summary>

```ts
declare const OpenAICompletionsCompatSchema: Type.TObject<{
	supportsStore: Type.TOptional<Type.TBoolean>;
	supportsDeveloperRole: Type.TOptional<Type.TBoolean>;
	supportsReasoningEffort: Type.TOptional<Type.TBoolean>;
	supportsUsageInStreaming: Type.TOptional<Type.TBoolean>;
	supportsFinishReason: Type.TOptional<Type.TBoolean>;
	maxTokensField: Type.TOptional<Type.TUnion<[Type.TLiteral<"max_completion_tokens">, Type.TLiteral<"max_tokens">]>>;
	requiresToolResultName: Type.TOptional<Type.TBoolean>;
	requiresNonNullAssistantContent: Type.TOptional<Type.TBoolean>;
	requiresToolsWithToolHistory: Type.TOptional<Type.TBoolean>;
	promptCacheKeyMode: Type.TOptional<Type.TUnion<[Type.TLiteral<"auto">, Type.TLiteral<"enabled">, Type.TLiteral<"disabled">]>>;
	requiresAssistantAfterToolResult: Type.TOptional<Type.TBoolean>;
	requiresThinkingAsText: Type.TOptional<Type.TBoolean>;
	requiresReasoningContentOnAssistantMessages: Type.TOptional<Type.TBoolean>;
	thinkingFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openrouter">, Type.TLiteral<"deepseek">, Type.TLiteral<"ant-ling">, Type.TLiteral<"together">, Type.TLiteral<"baseten">, Type.TLiteral<"zai">, Type.TLiteral<"qwen">, Type.TLiteral<"chat-template">, Type.TLiteral<"qwen-chat-template">, Type.TLiteral<"string-thinking">]>>;
	chatTemplateKwargs: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TUnion<[Type.TString, Type.TNumber, Type.TBoolean, Type.TNull, Type.TObject<{
		$var: Type.TUnion<[Type.TLiteral<"thinking.enabled">, Type.TLiteral<"thinking.effort">, Type.TLiteral<"thinking.budget">]>;
		omitWhenOff: Type.TOptional<Type.TBoolean>;
	}>]>>>;
	chatTemplateArgs: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TUnion<[Type.TString, Type.TNumber, Type.TBoolean, Type.TNull, Type.TObject<{
		$var: Type.TUnion<[Type.TLiteral<"thinking.enabled">, Type.TLiteral<"thinking.effort">, Type.TLiteral<"thinking.budget">]>;
		omitWhenOff: Type.TOptional<Type.TBoolean>;
	}>]>>>;
	openRouterRouting: Type.TOptional<Type.TObject<{
		allow_fallbacks: Type.TOptional<Type.TBoolean>;
		require_parameters: Type.TOptional<Type.TBoolean>;
		data_collection: Type.TOptional<Type.TUnion<[Type.TLiteral<"deny">, Type.TLiteral<"allow">]>>;
		zdr: Type.TOptional<Type.TBoolean>;
		enforce_distillable_text: Type.TOptional<Type.TBoolean>;
		order: Type.TOptional<Type.TArray<Type.TString>>;
		only: Type.TOptional<Type.TArray<Type.TString>>;
		ignore: Type.TOptional<Type.TArray<Type.TString>>;
		quantizations: Type.TOptional<Type.TArray<Type.TString>>;
		sort: Type.TOptional<Type.TUnion<[Type.TString, Type.TObject<{
			by: Type.TOptional<Type.TString>;
			partition: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
		}>]>>;
		max_price: Type.TOptional<Type.TObject<{
			prompt: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			completion: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			image: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			audio: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			request: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
		}>>;
		preferred_min_throughput: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
			p50: Type.TOptional<Type.TNumber>;
			p75: Type.TOptional<Type.TNumber>;
			p90: Type.TOptional<Type.TNumber>;
			p99: Type.TOptional<Type.TNumber>;
		}>]>>;
		preferred_max_latency: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
			p50: Type.TOptional<Type.TNumber>;
			p75: Type.TOptional<Type.TNumber>;
			p90: Type.TOptional<Type.TNumber>;
			p99: Type.TOptional<Type.TNumber>;
		}>]>>;
	}>>;
	vercelGatewayRouting: Type.TOptional<Type.TObject<{
		only: Type.TOptional<Type.TArray<Type.TString>>;
		order: Type.TOptional<Type.TArray<Type.TString>>;
	}>>;
	zaiToolStream: Type.TOptional<Type.TBoolean>;
	thinkingTokenBudgetField: Type.TOptional<Type.TUnion<[Type.TLiteral<"thinking_token_budget">, Type.TLiteral<"thinking_budget">, Type.TLiteral<"thinking_budget_tokens">]>>;
	supportsThinkingTokenBudget: Type.TOptional<Type.TBoolean>;
	supportsOpenAIGrammarTools: Type.TOptional<Type.TBoolean>;
	supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
	supportsMidConvoToolAdditions: Type.TOptional<Type.TBoolean>;
	supportsStrictMode: Type.TOptional<Type.TBoolean>;
	cacheControlFormat: Type.TOptional<Type.TLiteral<"anthropic">>;
	sendSessionAffinityHeaders: Type.TOptional<Type.TBoolean>;
	sessionAffinityFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>>;
	supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
	vllmPriority: Type.TOptional<Type.TNumber>;
}>;
```

</details>

## Symbol `OpenAIResponsesCompat`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L421).

```ts
export interface OpenAIResponsesCompat extends Static<typeof OpenAIResponsesCompatSchema> {
}
```

Referenced declarations: [`OpenAIResponsesCompatSchema`](compat-schema.md#symbol-openairesponsescompatschema).

## Symbol `OpenAIResponsesCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L227).

```ts
declare const OpenAIResponsesCompatSchema: Type.TObject<{
	promptCacheKeyMode: Type.TOptional<Type.TUnion<[Type.TLiteral<"auto">, Type.TLiteral<"enabled">, Type.TLiteral<"disabled">]>>;
	supportsDeveloperRole: Type.TOptional<Type.TBoolean>;
	supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
	sessionAffinityFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>>;
	supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
	supportsStrictMode: Type.TOptional<Type.TBoolean>;
	supportsOpenAIGrammarTools: Type.TOptional<Type.TBoolean>;
	supportsAdditionalTools: Type.TOptional<Type.TBoolean>;
	supportsToolSearch: Type.TOptional<Type.TBoolean>;
	supportsExplicitPromptCacheMode: Type.TOptional<Type.TBoolean>;
	supportsMidConvoEffort: Type.TOptional<Type.TBoolean>;
	supportsMaxOutputTokens: Type.TOptional<Type.TBoolean>;
}>;
```

## Symbol `OpenRouterRouting`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L417).

```ts
export interface OpenRouterRouting extends Static<typeof OpenRouterRoutingSchema> {
}
```

Referenced declarations: [`OpenRouterRoutingSchema`](compat-schema.md#symbol-openrouterroutingschema).

## Symbol `OpenRouterRoutingSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L40).

```ts
declare const OpenRouterRoutingSchema: Type.TObject<{
	allow_fallbacks: Type.TOptional<Type.TBoolean>;
	require_parameters: Type.TOptional<Type.TBoolean>;
	data_collection: Type.TOptional<Type.TUnion<[Type.TLiteral<"deny">, Type.TLiteral<"allow">]>>;
	zdr: Type.TOptional<Type.TBoolean>;
	enforce_distillable_text: Type.TOptional<Type.TBoolean>;
	order: Type.TOptional<Type.TArray<Type.TString>>;
	only: Type.TOptional<Type.TArray<Type.TString>>;
	ignore: Type.TOptional<Type.TArray<Type.TString>>;
	quantizations: Type.TOptional<Type.TArray<Type.TString>>;
	sort: Type.TOptional<Type.TUnion<[Type.TString, Type.TObject<{
		by: Type.TOptional<Type.TString>;
		partition: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
	}>]>>;
	max_price: Type.TOptional<Type.TObject<{
		prompt: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
		completion: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
		image: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
		audio: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
		request: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
	}>>;
	preferred_min_throughput: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
		p50: Type.TOptional<Type.TNumber>;
		p75: Type.TOptional<Type.TNumber>;
		p90: Type.TOptional<Type.TNumber>;
		p99: Type.TOptional<Type.TNumber>;
	}>]>>;
	preferred_max_latency: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
		p50: Type.TOptional<Type.TNumber>;
		p75: Type.TOptional<Type.TNumber>;
		p90: Type.TOptional<Type.TNumber>;
		p99: Type.TOptional<Type.TNumber>;
	}>]>>;
}>;
```

## Symbol `ProviderCompat`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L414).

```ts
export type ProviderCompat = Static<typeof ProviderCompatSchema>;
```

Referenced declarations: [`ProviderCompatSchema`](compat-schema.md#symbol-providercompatschema).

## Symbol `ProviderCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L381).

<details>
<summary>Declaration</summary>

```ts
declare const ProviderCompatSchema: Type.TObject<{
	supportsStore: Type.TOptional<Type.TBoolean>;
	supportsReasoningEffort: Type.TOptional<Type.TBoolean>;
	supportsUsageInStreaming: Type.TOptional<Type.TBoolean>;
	supportsFinishReason: Type.TOptional<Type.TBoolean>;
	maxTokensField: Type.TOptional<Type.TUnion<[Type.TLiteral<"max_completion_tokens">, Type.TLiteral<"max_tokens">]>>;
	requiresToolResultName: Type.TOptional<Type.TBoolean>;
	requiresNonNullAssistantContent: Type.TOptional<Type.TBoolean>;
	requiresToolsWithToolHistory: Type.TOptional<Type.TBoolean>;
	requiresAssistantAfterToolResult: Type.TOptional<Type.TBoolean>;
	requiresThinkingAsText: Type.TOptional<Type.TBoolean>;
	requiresReasoningContentOnAssistantMessages: Type.TOptional<Type.TBoolean>;
	thinkingFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openrouter">, Type.TLiteral<"deepseek">, Type.TLiteral<"ant-ling">, Type.TLiteral<"together">, Type.TLiteral<"baseten">, Type.TLiteral<"zai">, Type.TLiteral<"qwen">, Type.TLiteral<"chat-template">, Type.TLiteral<"qwen-chat-template">, Type.TLiteral<"string-thinking">]>>;
	chatTemplateKwargs: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TUnion<[Type.TString, Type.TNumber, Type.TBoolean, Type.TNull, Type.TObject<{
		$var: Type.TUnion<[Type.TLiteral<"thinking.enabled">, Type.TLiteral<"thinking.effort">, Type.TLiteral<"thinking.budget">]>;
		omitWhenOff: Type.TOptional<Type.TBoolean>;
	}>]>>>;
	chatTemplateArgs: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TUnion<[Type.TString, Type.TNumber, Type.TBoolean, Type.TNull, Type.TObject<{
		$var: Type.TUnion<[Type.TLiteral<"thinking.enabled">, Type.TLiteral<"thinking.effort">, Type.TLiteral<"thinking.budget">]>;
		omitWhenOff: Type.TOptional<Type.TBoolean>;
	}>]>>>;
	openRouterRouting: Type.TOptional<Type.TObject<{
		allow_fallbacks: Type.TOptional<Type.TBoolean>;
		require_parameters: Type.TOptional<Type.TBoolean>;
		data_collection: Type.TOptional<Type.TUnion<[Type.TLiteral<"deny">, Type.TLiteral<"allow">]>>;
		zdr: Type.TOptional<Type.TBoolean>;
		enforce_distillable_text: Type.TOptional<Type.TBoolean>;
		order: Type.TOptional<Type.TArray<Type.TString>>;
		only: Type.TOptional<Type.TArray<Type.TString>>;
		ignore: Type.TOptional<Type.TArray<Type.TString>>;
		quantizations: Type.TOptional<Type.TArray<Type.TString>>;
		sort: Type.TOptional<Type.TUnion<[Type.TString, Type.TObject<{
			by: Type.TOptional<Type.TString>;
			partition: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
		}>]>>;
		max_price: Type.TOptional<Type.TObject<{
			prompt: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			completion: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			image: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			audio: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
			request: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TString]>>;
		}>>;
		preferred_min_throughput: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
			p50: Type.TOptional<Type.TNumber>;
			p75: Type.TOptional<Type.TNumber>;
			p90: Type.TOptional<Type.TNumber>;
			p99: Type.TOptional<Type.TNumber>;
		}>]>>;
		preferred_max_latency: Type.TOptional<Type.TUnion<[Type.TNumber, Type.TObject<{
			p50: Type.TOptional<Type.TNumber>;
			p75: Type.TOptional<Type.TNumber>;
			p90: Type.TOptional<Type.TNumber>;
			p99: Type.TOptional<Type.TNumber>;
		}>]>>;
	}>>;
	vercelGatewayRouting: Type.TOptional<Type.TObject<{
		only: Type.TOptional<Type.TArray<Type.TString>>;
		order: Type.TOptional<Type.TArray<Type.TString>>;
	}>>;
	zaiToolStream: Type.TOptional<Type.TBoolean>;
	thinkingTokenBudgetField: Type.TOptional<Type.TUnion<[Type.TLiteral<"thinking_token_budget">, Type.TLiteral<"thinking_budget">, Type.TLiteral<"thinking_budget_tokens">]>>;
	supportsThinkingTokenBudget: Type.TOptional<Type.TBoolean>;
	supportsMidConvoToolAdditions: Type.TOptional<Type.TBoolean>;
	cacheControlFormat: Type.TOptional<Type.TLiteral<"anthropic">>;
	vllmPriority: Type.TOptional<Type.TNumber>;
	promptCacheKeyMode: Type.TOptional<Type.TUnion<[Type.TLiteral<"auto">, Type.TLiteral<"enabled">, Type.TLiteral<"disabled">]>>;
	supportsAdditionalTools: Type.TOptional<Type.TBoolean>;
	supportsToolSearch: Type.TOptional<Type.TBoolean>;
	supportsExplicitPromptCacheMode: Type.TOptional<Type.TBoolean>;
	supportsMaxOutputTokens: Type.TOptional<Type.TBoolean>;
	supportsEagerToolInputStreaming: Type.TOptional<Type.TBoolean>;
	supportsCacheControlOnTools: Type.TOptional<Type.TBoolean>;
	supportsTemperature: Type.TOptional<Type.TBoolean>;
	forceAdaptiveThinking: Type.TOptional<Type.TBoolean>;
	allowEmptySignature: Type.TOptional<Type.TBoolean>;
	supportsMessageThreads: Type.TOptional<Type.TBoolean>;
	supportsStrictTools: Type.TOptional<Type.TBoolean>;
	supportsMidConvoToolChanges: Type.TOptional<Type.TBoolean>;
	allowedFallbackModels: Type.TOptional<Type.TArray<Type.TObject<{
		provider: Type.TString;
		model: Type.TString;
		cost: Type.TObject<{
			input: Type.TNumber;
			output: Type.TNumber;
			cacheRead: Type.TNumber;
			cacheWrite: Type.TNumber;
			imageOutput: Type.TOptional<Type.TNumber>;
			tiers: Type.TOptional<Type.TArray<Type.TObject<{
				input: Type.TNumber;
				output: Type.TNumber;
				cacheRead: Type.TNumber;
				cacheWrite: Type.TNumber;
				inputTokensAbove: Type.TNumber;
			}>>>;
		}>;
	}>>>;
	supportsReasoningReplay: Type.TOptional<Type.TBoolean>;
	imageInput: Type.TOptional<Type.TUnion<[Type.TLiteral<"assets">, Type.TLiteral<"images">, Type.TLiteral<"state-image-urls">]>>;
	sendImageOptInHeader: Type.TOptional<Type.TBoolean>;
	supportsDeveloperRole: Type.TOptional<Type.TBoolean>;
	supportsMidConvoSystemMessages: Type.TOptional<Type.TBoolean>;
	sessionAffinityFormat: Type.TOptional<Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>>;
	supportsMidConvoEffort: Type.TOptional<Type.TBoolean>;
	supportsLongCacheRetention: Type.TOptional<Type.TBoolean>;
	supportsStrictMode: Type.TOptional<Type.TBoolean>;
	supportsOpenAIGrammarTools: Type.TOptional<Type.TBoolean>;
	sendSessionAffinityHeaders: Type.TOptional<Type.TBoolean>;
}>;
```

</details>

## Symbol `SessionAffinityFormat`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L416).

```ts
export type SessionAffinityFormat = Static<typeof SessionAffinityFormatSchema>;
```

Referenced declarations: [`SessionAffinityFormatSchema`](compat-schema.md#symbol-sessionaffinityformatschema).

## Symbol `SessionAffinityFormatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L4).

```ts
declare const SessionAffinityFormatSchema: Type.TUnion<[Type.TLiteral<"openai">, Type.TLiteral<"openai-nosession">, Type.TLiteral<"openrouter">]>;
```

## Symbol `SystemOneCompat`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L426).

```ts
export interface SystemOneCompat extends Static<typeof SystemOneCompatSchema> {
}
```

Referenced declarations: [`SystemOneCompatSchema`](compat-schema.md#symbol-systemonecompatschema).

## Symbol `SystemOneCompatSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L357).

```ts
declare const SystemOneCompatSchema: Type.TObject<{
	imageInput: Type.TOptional<Type.TUnion<[Type.TLiteral<"assets">, Type.TLiteral<"images">, Type.TLiteral<"state-image-urls">]>>;
	sendImageOptInHeader: Type.TOptional<Type.TBoolean>;
}>;
```

## Symbol `ThinkingTokenBudgetField`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L415).

```ts
export type ThinkingTokenBudgetField = Static<typeof ThinkingTokenBudgetFieldSchema>;
```

Referenced declarations: [`ThinkingTokenBudgetFieldSchema`](compat-schema.md#symbol-thinkingtokenbudgetfieldschema).

## Symbol `ThinkingTokenBudgetFieldSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L8).

```ts
declare const ThinkingTokenBudgetFieldSchema: Type.TUnion<[Type.TLiteral<"thinking_token_budget">, Type.TLiteral<"thinking_budget">, Type.TLiteral<"thinking_budget_tokens">]>;
```

## Symbol `VercelGatewayRouting`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L418).

```ts
export interface VercelGatewayRouting extends Static<typeof VercelGatewayRoutingSchema> {
}
```

Referenced declarations: [`VercelGatewayRoutingSchema`](compat-schema.md#symbol-vercelgatewayroutingschema).

## Symbol `VercelGatewayRoutingSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/compat-schema.ts#L100).

```ts
declare const VercelGatewayRoutingSchema: Type.TObject<{
	only: Type.TOptional<Type.TArray<Type.TString>>;
	order: Type.TOptional<Type.TArray<Type.TString>>;
}>;
```
