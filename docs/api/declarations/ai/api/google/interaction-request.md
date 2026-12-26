# packages/ai/src/api/google/interaction-request.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/google/interaction-request.ts`](../../../../../../packages/ai/src/api/google/interaction-request.ts).

## Symbol `InputPart`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/google/interaction-request.ts#L14).

```ts
type InputPart = {
	type: "text";
	text: string;
} | {
	type: "image";
	mime_type: string;
	data: string;
};
```

## Symbol `InteractionStep`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/google/interaction-request.ts#L17).

```ts
type InteractionStep = {
	type: "user_input" | "model_output";
	content: InputPart[];
} | {
	type: "thought";
	signature?: string;
	summary?: InputPart[];
} | {
	type: "function_call";
	id: string;
	name: string;
	arguments: JsonObject;
} | {
	type: "function_result";
	name: string;
	call_id: string;
	is_error: boolean;
	result: string | InputPart[];
};
```

Referenced declarations: [`InputPart`](interaction-request.md#symbol-inputpart), [`JsonObject`](../../json-types.md#symbol-jsonobject).

## Symbol `interactionRequest`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/interaction-request.ts#L29).

```ts
export declare function interactionRequest(model: Model<"google-interactions">, context: TranscriptContext, options: GoogleInteractionsOptions): {
	model: string;
	input: InteractionStep[];
	store: boolean;
	stream: boolean;
	system_instruction: string | undefined;
	tools: {
		type: "function";
		name: string;
		description: string;
		parameters: Record<string, unknown>;
	}[] | undefined;
	generation_config: {
		max_output_tokens: number | undefined;
		thinking_level: import("../shared/options.ts").ResolvedGoogleThinkingLevel | undefined;
		thinking_summaries: string | undefined;
		tool_choice: "any" | "auto" | "none" | undefined;
	};
};
```

Referenced declarations: [`GoogleInteractionsOptions`](../shared/options.md#symbol-googleinteractionsoptions), [`InteractionStep`](interaction-request.md#symbol-interactionstep), [`Model`](../../model-types.md#symbol-model), [`ResolvedGoogleThinkingLevel`](../shared/options.md#symbol-resolvedgooglethinkinglevel), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).
