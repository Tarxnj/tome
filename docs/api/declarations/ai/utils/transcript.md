# packages/ai/src/utils/transcript.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/transcript.ts`](../../../../../packages/ai/src/utils/transcript.ts).

## Symbol `SystemRecord`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L4).

```ts
type SystemRecord = Omit<SystemMessage, "timestamp" | "role"> & {
	role: string;
	timestamp?: number;
};
```

Referenced declarations: [`SystemMessage`](../message-types.md#symbol-systemmessage).

## Symbol `ToolStateChanges`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L109).

```ts
export interface ToolStateChanges {
	toolsAdded: Tool[];
	toolsRemoved: ToolReference[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `toolsAdded` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L110) |
| `toolsRemoved` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L111) |

Referenced declarations: [`Tool`](../message-types.md#symbol-tool), [`ToolReference`](../message-types.md#symbol-toolreference).

## Symbol `TranscriptMessages`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L5).

```ts
export type TranscriptMessages = readonly (Message | SystemRecord)[];
```

Referenced declarations: [`Message`](../message-types.md#symbol-message), [`SystemRecord`](transcript.md#symbol-systemrecord).

## Symbol `TranscriptToolSupport`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L155).

```ts
export type TranscriptToolSupport = "none" | "additions" | "changes";
```

## Symbol `TranscriptTools`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L156).

```ts
export interface TranscriptTools {
	requestTools: Tool[];
	foldedSystemMessages: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `requestTools` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L157) |
| `foldedSystemMessages` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L158) |

Referenced declarations: [`Tool`](../message-types.md#symbol-tool).

## Symbol `collapseSystemMessages`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L84).

```ts
export declare function collapseSystemMessages(context: TranscriptContext): TranscriptContext;
```

Referenced declarations: [`TranscriptContext`](../message-types.md#symbol-transcriptcontext).

## Symbol `createInitialSystemMessage`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L9).

```ts
export declare function createInitialSystemMessage(systemPrompt: string | undefined, tools: Tool[] | undefined): SystemMessage | undefined;
```

Referenced declarations: [`SystemMessage`](../message-types.md#symbol-systemmessage), [`Tool`](../message-types.md#symbol-tool).

## Symbol `declarationsEqual`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L103).

```ts
export declare function declarationsEqual(left: Tool, right: Tool): boolean;
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool).

## Symbol `getCurrentSystemMessage`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L57).

```ts
export declare function getCurrentSystemMessage(messages: TranscriptMessages): SystemMessage | undefined;
```

Referenced declarations: [`SystemMessage`](../message-types.md#symbol-systemmessage), [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `getCurrentSystemPrompt`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L80).

```ts
export declare function getCurrentSystemPrompt(messages: TranscriptMessages): string;
```

Referenced declarations: [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `getCurrentTools`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L54).

```ts
export declare function getCurrentTools(messages: TranscriptMessages): Tool[];
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool), [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `getDeclaredTools`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L125).

```ts
export declare function getDeclaredTools(messages: TranscriptMessages): Tool[];
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool), [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `getInitialSystemMessage`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L37).

```ts
export declare function getInitialSystemMessage(messages: TranscriptMessages): SystemMessage | undefined;
```

Referenced declarations: [`SystemMessage`](../message-types.md#symbol-systemmessage), [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `getToolStateChanges`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L113).

```ts
export declare function getToolStateChanges(previous: readonly Tool[], current: readonly Tool[]): ToolStateChanges;
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool), [`ToolStateChanges`](transcript.md#symbol-toolstatechanges).

## Symbol `hasNonAdditiveToolChanges`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L140).

```ts
export declare function hasNonAdditiveToolChanges(messages: TranscriptMessages): boolean;
```

Referenced declarations: [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `hasToolRedefinitions`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L128).

```ts
export declare function hasToolRedefinitions(messages: TranscriptMessages): boolean;
```

Referenced declarations: [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `normalizeContext`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L30).

```ts
export declare function normalizeContext(context: Context): TranscriptContext;
```

Referenced declarations: [`Context`](../message-types.md#symbol-context), [`TranscriptContext`](../message-types.md#symbol-transcriptcontext).

## Symbol `resolveTranscript`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L89).

```ts
export declare function resolveTranscript(context: TranscriptContext, supportsMidConvoSystemMessages: boolean | undefined): TranscriptContext;
```

Referenced declarations: [`TranscriptContext`](../message-types.md#symbol-transcriptcontext).

## Symbol `resolveTranscriptTools`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L160).

```ts
export declare function resolveTranscriptTools(messages: TranscriptMessages, support: TranscriptToolSupport): TranscriptTools;
```

Referenced declarations: [`TranscriptMessages`](transcript.md#symbol-transcriptmessages), [`TranscriptToolSupport`](transcript.md#symbol-transcripttoolsupport), [`TranscriptTools`](transcript.md#symbol-transcripttools).

## Symbol `toToolDeclaration`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L95).

```ts
export declare function toToolDeclaration(tool: Tool): Tool;
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool).

## Symbol `withoutInitialSystemMessage`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L42).

```ts
export declare function withoutInitialSystemMessage(messages: Message[]): Message[];
```

Referenced declarations: [`Message`](../message-types.md#symbol-message).
