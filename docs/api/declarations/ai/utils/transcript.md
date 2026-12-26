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

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L119).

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
| `toolsAdded` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L120) |
| `toolsRemoved` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L121) |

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

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L165).

```ts
export type TranscriptToolSupport = "none" | "additions" | "changes";
```

## Symbol `TranscriptTools`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L166).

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
| `requestTools` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L167) |
| `foldedSystemMessages` | [Source](../../../../../packages/ai/src/utils/transcript.ts#L168) |

Referenced declarations: [`Tool`](../message-types.md#symbol-tool).

## Symbol `collapseSystemMessages`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L94).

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

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L113).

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

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L90).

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

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L135).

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

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L123).

```ts
export declare function getToolStateChanges(previous: readonly Tool[], current: readonly Tool[]): ToolStateChanges;
```

Referenced declarations: [`Tool`](../message-types.md#symbol-tool), [`ToolStateChanges`](transcript.md#symbol-toolstatechanges).

## Symbol `hasNonAdditiveToolChanges`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L150).

```ts
export declare function hasNonAdditiveToolChanges(messages: TranscriptMessages): boolean;
```

Referenced declarations: [`TranscriptMessages`](transcript.md#symbol-transcriptmessages).

## Symbol `hasToolRedefinitions`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L138).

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

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L99).

```ts
export declare function resolveTranscript(context: TranscriptContext, supportsMidConvoSystemMessages: boolean | undefined): TranscriptContext;
```

Referenced declarations: [`TranscriptContext`](../message-types.md#symbol-transcriptcontext).

## Symbol `resolveTranscriptTools`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L170).

```ts
export declare function resolveTranscriptTools(messages: TranscriptMessages, support: TranscriptToolSupport): TranscriptTools;
```

Referenced declarations: [`TranscriptMessages`](transcript.md#symbol-transcriptmessages), [`TranscriptToolSupport`](transcript.md#symbol-transcripttoolsupport), [`TranscriptTools`](transcript.md#symbol-transcripttools).

## Symbol `toToolDeclaration`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/transcript.ts#L105).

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
