# packages/ai/src/api/tome/messages.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/tome/messages.ts`](../../../../../../packages/ai/src/api/tome/messages.ts).

## Symbol `TomeMessagesEvent`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/tome/messages.ts#L33).

```ts
export type TomeMessagesEvent = {
	type: "start";
} | {
	type: "text_start";
	contentIndex: number;
} | {
	type: "thinking_start";
	contentIndex: number;
} | {
	type: "text_delta";
	contentIndex: number;
	delta: string;
} | {
	type: "thinking_delta";
	contentIndex: number;
	delta: string;
} | {
	type: "toolcall_delta";
	contentIndex: number;
	delta: string;
} | {
	type: "text_end";
	contentIndex: number;
	content: string;
	contentSignature?: string;
} | {
	type: "thinking_end";
	contentIndex: number;
	content: string;
	contentSignature?: string;
	redacted?: boolean;
} | {
	type: "toolcall_start";
	contentIndex: number;
	id: string;
	toolName: string;
} | {
	type: "toolcall_end";
	contentIndex: number;
	toolCall: ToolCall;
} | {
	type: "done";
	reason: "stop" | "length" | "toolUse";
	usage: AssistantMessage["usage"];
	responseId?: string;
	responseModel?: string;
	providerThinkingLevel?: string;
	rewrite?: TomeMessagesRewriteImpact;
} | {
	type: "error";
	reason: "error" | "aborted";
	usage: AssistantMessage["usage"];
	errorMessage?: string;
	responseId?: string;
	responseModel?: string;
	providerThinkingLevel?: string;
	rewrite?: TomeMessagesRewriteImpact;
};
```

Referenced declarations: [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`TomeMessagesRewriteImpact`](messages.md#symbol-tomemessagesrewriteimpact), [`ToolCall`](../../message-types.md#symbol-toolcall).

## Symbol `TomeMessagesResponseError`

Kind: class.

[Source declaration](../../../../../../packages/ai/src/api/tome/messages.ts#L63).

```ts
export declare class TomeMessagesResponseError extends Error {
	code: string | undefined;
	readonly status: number | undefined;
	readonly headers: Headers | undefined;
	readonly diagnosticDetails: JsonObject;
	constructor(message: string, code: string | undefined, details: JsonObject, status?: number, headers?: Headers);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../../../packages/ai/src/api/tome/messages.ts#L64) |
| `status` | [Source](../../../../../../packages/ai/src/api/tome/messages.ts#L65) |
| `headers` | [Source](../../../../../../packages/ai/src/api/tome/messages.ts#L66) |
| `diagnosticDetails` | [Source](../../../../../../packages/ai/src/api/tome/messages.ts#L67) |
| `constructor` | [Source](../../../../../../packages/ai/src/api/tome/messages.ts#L68) |

Referenced declarations: [`JsonObject`](../../json-types.md#symbol-jsonobject).

## Symbol `TomeMessagesRewriteImpact`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/tome/messages.ts#L25).

```ts
export type TomeMessagesRewriteImpact = {
	policyId: string;
	policyVersion: number;
	changed: boolean;
	tokenCountChange: number;
	messageCountChange: number;
	systemPromptChanged: boolean;
};
```

## Symbol `stream`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/tome/messages.ts#L257).

```ts
declare const stream: StreamFunction<"tome-messages", TomeMessagesOptions>;
```

Referenced declarations: [`StreamFunction`](../../provider-options.md#symbol-streamfunction), [`TomeMessagesOptions`](../shared/options.md#symbol-tomemessagesoptions).

## Symbol `streamSimple`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/tome/messages.ts#L370).

```ts
declare const streamSimple: StreamFunction<"tome-messages", SimpleStreamOptions>;
```

Referenced declarations: [`SimpleStreamOptions`](../../provider-options.md#symbol-simplestreamoptions), [`StreamFunction`](../../provider-options.md#symbol-streamfunction).
