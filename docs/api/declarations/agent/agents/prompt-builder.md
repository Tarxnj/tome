# packages/agent/src/agents/prompt-builder.ts

[API index](../../../README.md)

Source: [`packages/agent/src/agents/prompt-builder.ts`](../../../../../packages/agent/src/agents/prompt-builder.ts).

## Symbol `SystemDraft`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/prompt-builder.ts#L51).

```ts
type SystemDraft = EntryBody<never> & {
	readonly model: readonly SystemMessage[];
};
```

Referenced declarations: [`EntryBody`](../conversations/conversation-records.md#symbol-entrybody), [`SystemMessage`](../../ai/message-types.md#symbol-systemmessage).

## Symbol `planSystemEntries`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/prompt-builder.ts#L95).

```ts
export declare function planSystemEntries(view: ContextView, desired: ReadonlyMap<string, string>, tools: readonly Tool[], timestamp: number): SystemDraft[];
```

Referenced declarations: [`ContextView`](../conversations/conversation-records.md#symbol-contextview), [`SystemDraft`](prompt-builder.md#symbol-systemdraft), [`Tool`](../../ai/message-types.md#symbol-tool).

## Symbol `renderSections`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/prompt-builder.ts#L24).

```ts
export declare function renderSections<T extends ToolRegistration>(sections: readonly PromptSection<T>[], input: PromptInput<T>, shown: ReadonlyMap<string, string>, report: (error: unknown, section: PromptSection<T>) => void, context: Context): Promise<Map<string, string>>;
```

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`PromptInput`](../extensions/hooks.md#symbol-promptinput), [`PromptSection`](../extensions/hooks.md#symbol-promptsection), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `replaySections`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/prompt-builder.ts#L10).

```ts
export declare function replaySections(messages: readonly Message[]): Map<string, string>;
```

Referenced declarations: [`Message`](../../ai/message-types.md#symbol-message).
