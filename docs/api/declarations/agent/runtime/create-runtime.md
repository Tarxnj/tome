# packages/agent/src/runtime/create-runtime.ts

[API index](../../../README.md)

Source: [`packages/agent/src/runtime/create-runtime.ts`](../../../../../packages/agent/src/runtime/create-runtime.ts).

## Symbol `DEFAULT_RUNTIME_IDENTITY`

Kind: value.

[Source declaration](../../../../../packages/agent/src/runtime/create-runtime.ts#L93).

```ts
declare const DEFAULT_RUNTIME_IDENTITY: ClientIdentity;
```

Referenced declarations: [`ClientIdentity`](../../ai/utils/client-identity.md#symbol-clientidentity).

## Symbol `createRuntime`

Kind: function.

[Source declaration](../../../../../packages/agent/src/runtime/create-runtime.ts#L107).

```ts
export declare function createRuntime<T extends ToolRegistration = ToolRegistration>(options: CreateRuntimeOptions<NoInfer<T>>): AgentRuntime<T>;
```

Referenced declarations: [`AgentRuntime`](agent-runtime.md#symbol-agentruntime), [`CreateRuntimeOptions`](agent-runtime.md#symbol-createruntimeoptions), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `requireConversation`

Kind: function.

[Source declaration](../../../../../packages/agent/src/runtime/create-runtime.ts#L1453).

```ts
export declare function requireConversation<T extends ToolRegistration>(runtime: AgentRuntime<T>, id: ConversationId, context?: Context): Promise<Conversation<T>>;
```

Referenced declarations: [`AgentRuntime`](agent-runtime.md#symbol-agentruntime), [`Context`](../../core/context/index.md#symbol-context), [`Conversation`](agent-runtime.md#symbol-conversation), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
