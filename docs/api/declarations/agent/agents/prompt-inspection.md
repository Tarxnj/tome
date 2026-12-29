# packages/agent/src/agents/prompt-inspection.ts

[API index](../../../README.md)

Source: [`packages/agent/src/agents/prompt-inspection.ts`](../../../../../packages/agent/src/agents/prompt-inspection.ts).

## Symbol `PromptComposition`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/prompt-inspection.ts#L96).

```ts
export type PromptComposition = ReturnType<typeof describePrompt>;
```

Referenced declarations: [`describePrompt`](prompt-inspection.md#symbol-describeprompt).

## Symbol `PromptObservation`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/agents/prompt-inspection.ts#L99).

```ts
export interface PromptObservation {
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly stepKey: string;
	readonly provider: string;
	readonly modelId: string;
	readonly thinkingLevel: string;
	readonly attempt: number;
	readonly at: number;
	readonly composition: PromptComposition;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `conversationId` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L100) |
| `runId` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L101) |
| `stepKey` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L102) |
| `provider` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L103) |
| `modelId` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L104) |
| `thinkingLevel` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L105) |
| `attempt` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L106) |
| `at` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L107) |
| `composition` | [Source](../../../../../packages/agent/src/agents/prompt-inspection.ts#L108) |

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`PromptComposition`](prompt-inspection.md#symbol-promptcomposition).

## Symbol `describePrompt`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/prompt-inspection.ts#L48).

```ts
export declare function describePrompt(messages: readonly Message[], agent?: ResolvedAgent): {
	bytes: number;
	tokens: number;
	redacted: boolean;
	prompt: string;
	sections: {
		bytes: number;
		tokens: number;
		redacted: boolean;
		key: string;
		text: string;
		extension: string;
	}[];
	tools: {
		bytes: number;
		tokens: number;
		redacted: boolean;
		name: string;
		nested: boolean;
		declaration: string;
		extension: string;
	}[];
	extensions: {
		name: string;
		tools: string[];
		sections: string[];
		hooks: string[];
		wraps: {
			kind: "section" | "tool";
			target: string;
		}[];
	}[];
};
```

Referenced declarations: [`Message`](../../ai/message-types.md#symbol-message), [`ResolvedAgent`](../extensions/agent-extension.md#symbol-resolvedagent).

## Symbol `redactPromptSecrets`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/prompt-inspection.ts#L16).

```ts
export declare function redactPromptSecrets(value: string): string;
```
