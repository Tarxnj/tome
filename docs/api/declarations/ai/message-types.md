# packages/ai/src/message-types.ts

[API index](../../README.md)

Source: [`packages/ai/src/message-types.ts`](../../../../packages/ai/src/message-types.ts).

## Symbol `AssistantImages`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L120).

```ts
export interface AssistantImages {
	api: ImageApi;
	provider: ProviderId;
	model: string;
	output: ImagesOutputContent[];
	responseId?: string;
	usage?: Usage;
	stopReason: ImagesStopReason;
	errorMessage?: string;
	timestamp: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../packages/ai/src/message-types.ts#L121) |
| `provider` | [Source](../../../../packages/ai/src/message-types.ts#L122) |
| `model` | [Source](../../../../packages/ai/src/message-types.ts#L123) |
| `output` | [Source](../../../../packages/ai/src/message-types.ts#L124) |
| `responseId` | [Source](../../../../packages/ai/src/message-types.ts#L125) |
| `usage` | [Source](../../../../packages/ai/src/message-types.ts#L126) |
| `stopReason` | [Source](../../../../packages/ai/src/message-types.ts#L127) |
| `errorMessage` | [Source](../../../../packages/ai/src/message-types.ts#L128) |
| `timestamp` | [Source](../../../../packages/ai/src/message-types.ts#L129) |

Referenced declarations: [`ImageApi`](model-types.md#symbol-imageapi), [`ImagesOutputContent`](message-types.md#symbol-imagesoutputcontent), [`ImagesStopReason`](message-types.md#symbol-imagesstopreason), [`ProviderId`](model-types.md#symbol-providerid), [`Usage`](message-types.md#symbol-usage).

## Symbol `AssistantMessage`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L65).

```ts
export interface AssistantMessage {
	role: "assistant";
	content: (TextContent | ThinkingContent | ToolCall)[];
	api: Api;
	provider: ProviderId;
	model: string;
	responseModel?: string;
	responseId?: string;
	providerThinkingLevel?: string;
	thinkingLevel?: ModelThinkingLevel;
	diagnostics?: AssistantMessageDiagnostic[];
	usage: Usage;
	stopReason: StopReason;
	deferred?: DeferredHandle;
	errorMessage?: string;
	rawStopReason?: string;
	endTurn?: boolean;
	timestamp: number;
	durationMs?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `role` | [Source](../../../../packages/ai/src/message-types.ts#L66) |
| `content` | [Source](../../../../packages/ai/src/message-types.ts#L67) |
| `api` | [Source](../../../../packages/ai/src/message-types.ts#L68) |
| `provider` | [Source](../../../../packages/ai/src/message-types.ts#L69) |
| `model` | [Source](../../../../packages/ai/src/message-types.ts#L70) |
| `responseModel` | [Source](../../../../packages/ai/src/message-types.ts#L71) |
| `responseId` | [Source](../../../../packages/ai/src/message-types.ts#L72) |
| `providerThinkingLevel` | [Source](../../../../packages/ai/src/message-types.ts#L73) |
| `thinkingLevel` | [Source](../../../../packages/ai/src/message-types.ts#L74) |
| `diagnostics` | [Source](../../../../packages/ai/src/message-types.ts#L75) |
| `usage` | [Source](../../../../packages/ai/src/message-types.ts#L76) |
| `stopReason` | [Source](../../../../packages/ai/src/message-types.ts#L77) |
| `deferred` | [Source](../../../../packages/ai/src/message-types.ts#L78) |
| `errorMessage` | [Source](../../../../packages/ai/src/message-types.ts#L79) |
| `rawStopReason` | [Source](../../../../packages/ai/src/message-types.ts#L80) |
| `endTurn` | [Source](../../../../packages/ai/src/message-types.ts#L81) |
| `timestamp` | [Source](../../../../packages/ai/src/message-types.ts#L82) |
| `durationMs` | [Source](../../../../packages/ai/src/message-types.ts#L83) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessageDiagnostic`](utils/diagnostics.md#symbol-assistantmessagediagnostic), [`DeferredHandle`](message-types.md#symbol-deferredhandle), [`ModelThinkingLevel`](providers/model-schema.md#symbol-modelthinkinglevel), [`ProviderId`](model-types.md#symbol-providerid), [`StopReason`](message-types.md#symbol-stopreason), [`TextContent`](model-types.md#symbol-textcontent), [`ThinkingContent`](model-types.md#symbol-thinkingcontent), [`ToolCall`](message-types.md#symbol-toolcall), [`Usage`](message-types.md#symbol-usage).

## Symbol `AssistantMessageEvent`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L200).

```ts
export type AssistantMessageEvent = {
	type: "start";
	partial: AssistantMessage;
} | {
	type: "text_start";
	contentIndex: number;
	partial: AssistantMessage;
} | {
	type: "text_delta";
	contentIndex: number;
	delta: string;
	partial: AssistantMessage;
} | {
	type: "text_end";
	contentIndex: number;
	content: string;
	partial: AssistantMessage;
} | {
	type: "thinking_start";
	contentIndex: number;
	partial: AssistantMessage;
} | {
	type: "thinking_delta";
	contentIndex: number;
	delta: string;
	partial: AssistantMessage;
} | {
	type: "thinking_end";
	contentIndex: number;
	content: string;
	partial: AssistantMessage;
} | {
	type: "toolcall_start";
	contentIndex: number;
	partial: AssistantMessage;
} | {
	type: "toolcall_delta";
	contentIndex: number;
	delta: string;
	partial: AssistantMessage;
} | {
	type: "toolcall_end";
	contentIndex: number;
	toolCall: ToolCall;
	partial: AssistantMessage;
} | {
	type: "done";
	reason: Extract<StopReason, "stop" | "length" | "toolUse" | "deferred">;
	message: AssistantMessage;
} | {
	type: "error";
	reason: Extract<StopReason, "aborted" | "error">;
	error: AssistantMessage;
};
```

Referenced declarations: [`AssistantMessage`](message-types.md#symbol-assistantmessage), [`StopReason`](message-types.md#symbol-stopreason), [`ToolCall`](message-types.md#symbol-toolcall).

## Symbol `ClassifierAnswer`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L167).

```ts
export type ClassifierAnswer = ClassifierChoiceAnswer | ClassifierScoreAnswer | ClassifierBoolAnswer;
```

Referenced declarations: [`ClassifierBoolAnswer`](message-types.md#symbol-classifierboolanswer), [`ClassifierChoiceAnswer`](message-types.md#symbol-classifierchoiceanswer), [`ClassifierScoreAnswer`](message-types.md#symbol-classifierscoreanswer).

## Symbol `ClassifierBoolAnswer`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L163).

```ts
export interface ClassifierBoolAnswer {
	type: "bool";
	probability: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/message-types.ts#L164) |
| `probability` | [Source](../../../../packages/ai/src/message-types.ts#L165) |

## Symbol `ClassifierBoolQuestion`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L141).

```ts
export interface ClassifierBoolQuestion {
	type: "bool";
	instructions: string;
	criteria: {
		true: string;
		false: string;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/message-types.ts#L142) |
| `instructions` | [Source](../../../../packages/ai/src/message-types.ts#L143) |
| `criteria` | [Source](../../../../packages/ai/src/message-types.ts#L144) |

## Symbol `ClassifierChoiceAnswer`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L152).

```ts
export interface ClassifierChoiceAnswer {
	type: "choice";
	choice: string;
	probabilities: Record<string, number>;
	confidence: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/message-types.ts#L153) |
| `choice` | [Source](../../../../packages/ai/src/message-types.ts#L154) |
| `probabilities` | [Source](../../../../packages/ai/src/message-types.ts#L155) |
| `confidence` | [Source](../../../../packages/ai/src/message-types.ts#L156) |

## Symbol `ClassifierChoiceQuestion`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L131).

```ts
export interface ClassifierChoiceQuestion {
	type: "choice";
	instructions: string;
	criteria: Record<string, string>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/message-types.ts#L132) |
| `instructions` | [Source](../../../../packages/ai/src/message-types.ts#L133) |
| `criteria` | [Source](../../../../packages/ai/src/message-types.ts#L134) |

## Symbol `ClassifierContext`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L147).

```ts
export interface ClassifierContext {
	state: JsonObject;
	images?: ImageContent[];
	questions: Record<string, ClassifierQuestion>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `state` | [Source](../../../../packages/ai/src/message-types.ts#L148) |
| `images` | [Source](../../../../packages/ai/src/message-types.ts#L149) |
| `questions` | [Source](../../../../packages/ai/src/message-types.ts#L150) |

Referenced declarations: [`ClassifierQuestion`](message-types.md#symbol-classifierquestion), [`ImageContent`](model-types.md#symbol-imagecontent), [`JsonObject`](json-types.md#symbol-jsonobject).

## Symbol `ClassifierQuestion`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L146).

```ts
export type ClassifierQuestion = ClassifierChoiceQuestion | ClassifierScoreQuestion | ClassifierBoolQuestion;
```

Referenced declarations: [`ClassifierBoolQuestion`](message-types.md#symbol-classifierboolquestion), [`ClassifierChoiceQuestion`](message-types.md#symbol-classifierchoicequestion), [`ClassifierScoreQuestion`](message-types.md#symbol-classifierscorequestion).

## Symbol `ClassifierResult`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L169).

```ts
export interface ClassifierResult {
	api: ClassifierApi;
	provider: ProviderId;
	model: string;
	answers: Record<string, ClassifierAnswer>;
	usage?: Usage;
	responseId?: string;
	stopReason: ClassifierStopReason;
	errorMessage?: string;
	timestamp: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../packages/ai/src/message-types.ts#L170) |
| `provider` | [Source](../../../../packages/ai/src/message-types.ts#L171) |
| `model` | [Source](../../../../packages/ai/src/message-types.ts#L172) |
| `answers` | [Source](../../../../packages/ai/src/message-types.ts#L173) |
| `usage` | [Source](../../../../packages/ai/src/message-types.ts#L174) |
| `responseId` | [Source](../../../../packages/ai/src/message-types.ts#L175) |
| `stopReason` | [Source](../../../../packages/ai/src/message-types.ts#L176) |
| `errorMessage` | [Source](../../../../packages/ai/src/message-types.ts#L177) |
| `timestamp` | [Source](../../../../packages/ai/src/message-types.ts#L178) |

Referenced declarations: [`ClassifierAnswer`](message-types.md#symbol-classifieranswer), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierStopReason`](message-types.md#symbol-classifierstopreason), [`ProviderId`](model-types.md#symbol-providerid), [`Usage`](message-types.md#symbol-usage).

## Symbol `ClassifierScoreAnswer`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L158).

```ts
export interface ClassifierScoreAnswer {
	type: "score";
	score: number;
	confidence: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/message-types.ts#L159) |
| `score` | [Source](../../../../packages/ai/src/message-types.ts#L160) |
| `confidence` | [Source](../../../../packages/ai/src/message-types.ts#L161) |

## Symbol `ClassifierScoreQuestion`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L136).

```ts
export interface ClassifierScoreQuestion {
	type: "score";
	instructions: string;
	criteria: string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/message-types.ts#L137) |
| `instructions` | [Source](../../../../packages/ai/src/message-types.ts#L138) |
| `criteria` | [Source](../../../../packages/ai/src/message-types.ts#L139) |

## Symbol `ClassifierStopReason`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L168).

```ts
export type ClassifierStopReason = "stop" | "error" | "aborted";
```

## Symbol `ConstrainedSamplingConfig`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L182).

```ts
export type ConstrainedSamplingConfig = {
	type: "json_schema";
	strict: "prefer" | "require";
} | {
	type: "grammar";
	variants: GrammarVariants;
};
```

Referenced declarations: [`GrammarVariants`](message-types.md#symbol-grammarvariants).

## Symbol `Context`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L193).

```ts
export interface Context {
	systemPrompt?: string;
	messages: Message[];
	tools?: Tool[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `systemPrompt` | [Source](../../../../packages/ai/src/message-types.ts#L194) |
| `messages` | [Source](../../../../packages/ai/src/message-types.ts#L195) |
| `tools` | [Source](../../../../packages/ai/src/message-types.ts#L196) |

Referenced declarations: [`Message`](message-types.md#symbol-message), [`Tool`](message-types.md#symbol-tool).

## Symbol `DeferredHandle`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L43).

```ts
export interface DeferredHandle {
	provider: string;
	modelId: string;
	api: string;
	id: string;
	expiresAt?: number;
	pollAfterMs?: number;
	data?: JsonValue;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `provider` | [Source](../../../../packages/ai/src/message-types.ts#L44) |
| `modelId` | [Source](../../../../packages/ai/src/message-types.ts#L45) |
| `api` | [Source](../../../../packages/ai/src/message-types.ts#L46) |
| `id` | [Source](../../../../packages/ai/src/message-types.ts#L47) |
| `expiresAt` | [Source](../../../../packages/ai/src/message-types.ts#L48) |
| `pollAfterMs` | [Source](../../../../packages/ai/src/message-types.ts#L49) |
| `data` | [Source](../../../../packages/ai/src/message-types.ts#L50) |

Referenced declarations: [`JsonValue`](json-types.md#symbol-jsonvalue).

## Symbol `GrammarFormat`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L180).

```ts
export type GrammarFormat = "openai_lark" | "openai_regex";
```

## Symbol `GrammarVariants`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L181).

```ts
export type GrammarVariants = Partial<Record<GrammarFormat, string>>;
```

Referenced declarations: [`GrammarFormat`](message-types.md#symbol-grammarformat).

## Symbol `ImagesContext`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L116).

```ts
export interface ImagesContext {
	input: ImagesInputContent[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `input` | [Source](../../../../packages/ai/src/message-types.ts#L117) |

Referenced declarations: [`ImagesInputContent`](message-types.md#symbol-imagesinputcontent).

## Symbol `ImagesInputContent`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L114).

```ts
export type ImagesInputContent = TextContent | ImageContent;
```

Referenced declarations: [`ImageContent`](model-types.md#symbol-imagecontent), [`TextContent`](model-types.md#symbol-textcontent).

## Symbol `ImagesOutputContent`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L115).

```ts
export type ImagesOutputContent = TextContent | ImageContent;
```

Referenced declarations: [`ImageContent`](model-types.md#symbol-imagecontent), [`TextContent`](model-types.md#symbol-textcontent).

## Symbol `ImagesStopReason`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L119).

```ts
export type ImagesStopReason = "stop" | "error" | "aborted";
```

## Symbol `Message`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L113).

```ts
export type Message = SystemMessage | UserMessage | AssistantMessage | ToolResultMessage;
```

Referenced declarations: [`AssistantMessage`](message-types.md#symbol-assistantmessage), [`SystemMessage`](message-types.md#symbol-systemmessage), [`ToolResultMessage`](message-types.md#symbol-toolresultmessage), [`UserMessage`](message-types.md#symbol-usermessage).

## Symbol `NestedToolCallRecord`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L85).

```ts
export interface NestedToolCallRecord {
	id: string;
	name: string;
	arguments?: JsonObject;
	argumentsBytes?: number;
	status: "ok" | "error" | "unfinished";
	durationMs?: number;
	error?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../packages/ai/src/message-types.ts#L86) |
| `name` | [Source](../../../../packages/ai/src/message-types.ts#L87) |
| `arguments` | [Source](../../../../packages/ai/src/message-types.ts#L88) |
| `argumentsBytes` | [Source](../../../../packages/ai/src/message-types.ts#L89) |
| `status` | [Source](../../../../packages/ai/src/message-types.ts#L90) |
| `durationMs` | [Source](../../../../packages/ai/src/message-types.ts#L91) |
| `error` | [Source](../../../../packages/ai/src/message-types.ts#L92) |

Referenced declarations: [`JsonObject`](json-types.md#symbol-jsonobject).

## Symbol `NestedToolCalls`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L94).

```ts
export interface NestedToolCalls {
	calls: NestedToolCallRecord[];
	complete: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `calls` | [Source](../../../../packages/ai/src/message-types.ts#L95) |
| `complete` | [Source](../../../../packages/ai/src/message-types.ts#L96) |

Referenced declarations: [`NestedToolCallRecord`](message-types.md#symbol-nestedtoolcallrecord).

## Symbol `StopReason`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L42).

```ts
export type StopReason = "pending" | "stop" | "length" | "toolUse" | "error" | "aborted" | "deferred";
```

## Symbol `SystemMessage`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L52).

```ts
export interface SystemMessage {
	role: "system";
	content: string | TextContent[];
	sections?: Record<string, string | null>;
	toolsAdded?: Tool[];
	toolsRemoved?: ToolReference[];
	timestamp: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `role` | [Source](../../../../packages/ai/src/message-types.ts#L53) |
| `content` | [Source](../../../../packages/ai/src/message-types.ts#L54) |
| `sections` | [Source](../../../../packages/ai/src/message-types.ts#L55) |
| `toolsAdded` | [Source](../../../../packages/ai/src/message-types.ts#L56) |
| `toolsRemoved` | [Source](../../../../packages/ai/src/message-types.ts#L57) |
| `timestamp` | [Source](../../../../packages/ai/src/message-types.ts#L58) |

Referenced declarations: [`TextContent`](model-types.md#symbol-textcontent), [`Tool`](message-types.md#symbol-tool), [`ToolReference`](message-types.md#symbol-toolreference).

## Symbol `Tool`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L184).

```ts
export interface Tool<P extends object = object> {
	name: string;
	description: string;
	parameters: P;
	constrainedSampling?: false | ConstrainedSamplingConfig;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/ai/src/message-types.ts#L185) |
| `description` | [Source](../../../../packages/ai/src/message-types.ts#L186) |
| `parameters` | [Source](../../../../packages/ai/src/message-types.ts#L187) |
| `constrainedSampling` | [Source](../../../../packages/ai/src/message-types.ts#L188) |

Referenced declarations: [`ConstrainedSamplingConfig`](message-types.md#symbol-constrainedsamplingconfig).

## Symbol `ToolCall`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L15).

```ts
export interface ToolCall {
	type: "toolCall";
	id: string;
	name: string;
	arguments: JsonObject;
	thoughtSignature?: string;
	namespace?: string;
	argumentsError?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/message-types.ts#L16) |
| `id` | [Source](../../../../packages/ai/src/message-types.ts#L17) |
| `name` | [Source](../../../../packages/ai/src/message-types.ts#L18) |
| `arguments` | [Source](../../../../packages/ai/src/message-types.ts#L19) |
| `thoughtSignature` | [Source](../../../../packages/ai/src/message-types.ts#L20) |
| `namespace` | [Source](../../../../packages/ai/src/message-types.ts#L21) |
| `argumentsError` | [Source](../../../../packages/ai/src/message-types.ts#L22) |

Referenced declarations: [`JsonObject`](json-types.md#symbol-jsonobject).

## Symbol `ToolReference`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L190).

```ts
export interface ToolReference {
	name: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/ai/src/message-types.ts#L191) |

## Symbol `ToolResultMessage`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L98).

```ts
export type ToolResultMessage<D = JsonValue> = JsonCompatible<D> extends true ? {
	role: "toolResult";
	toolCallId: string;
	toolName: string;
	content: (TextContent | ImageContent)[];
	details?: JsonRepresentation<D>;
	usage?: Usage;
	nestedCalls?: NestedToolCalls;
	isError: boolean;
	timestamp: number;
	durationMs?: number;
} : never;
```

Referenced declarations: [`ImageContent`](model-types.md#symbol-imagecontent), [`JsonCompatible`](json-types.md#symbol-jsoncompatible), [`JsonRepresentation`](json-types.md#symbol-jsonrepresentation), [`JsonValue`](json-types.md#symbol-jsonvalue), [`NestedToolCalls`](message-types.md#symbol-nestedtoolcalls), [`TextContent`](model-types.md#symbol-textcontent), [`Usage`](message-types.md#symbol-usage).

## Symbol `TranscriptContext`

Kind: type.

[Source declaration](../../../../packages/ai/src/message-types.ts#L199).

```ts
export type TranscriptContext = {
	messages: Message[];
	readonly [transcriptContextBrand]: true;
};
```

Referenced declarations: [`Message`](message-types.md#symbol-message), [`transcriptContextBrand`](message-types.md#symbol-transcriptcontextbrand).

## Symbol `Usage`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L24).

```ts
export interface Usage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cacheWrite1h?: number;
	reasoning?: number;
	imageOutput?: number;
	totalTokens: number;
	cost: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		total: number;
		totalFromProvider?: boolean;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `input` | [Source](../../../../packages/ai/src/message-types.ts#L25) |
| `output` | [Source](../../../../packages/ai/src/message-types.ts#L26) |
| `cacheRead` | [Source](../../../../packages/ai/src/message-types.ts#L27) |
| `cacheWrite` | [Source](../../../../packages/ai/src/message-types.ts#L28) |
| `cacheWrite1h` | [Source](../../../../packages/ai/src/message-types.ts#L29) |
| `reasoning` | [Source](../../../../packages/ai/src/message-types.ts#L30) |
| `imageOutput` | [Source](../../../../packages/ai/src/message-types.ts#L31) |
| `totalTokens` | [Source](../../../../packages/ai/src/message-types.ts#L32) |
| `cost` | [Source](../../../../packages/ai/src/message-types.ts#L33) |

## Symbol `UserMessage`

Kind: interface.

[Source declaration](../../../../packages/ai/src/message-types.ts#L60).

```ts
export interface UserMessage {
	role: "user";
	content: string | (TextContent | ImageContent)[];
	timestamp: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `role` | [Source](../../../../packages/ai/src/message-types.ts#L61) |
| `content` | [Source](../../../../packages/ai/src/message-types.ts#L62) |
| `timestamp` | [Source](../../../../packages/ai/src/message-types.ts#L63) |

Referenced declarations: [`ImageContent`](model-types.md#symbol-imagecontent), [`TextContent`](model-types.md#symbol-textcontent).

## Symbol `transcriptContextBrand`

Kind: value.

[Source declaration](../../../../packages/ai/src/message-types.ts#L198).

```ts
declare const transcriptContextBrand: unique symbol;
```
