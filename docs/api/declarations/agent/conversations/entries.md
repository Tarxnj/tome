# packages/agent/src/conversations/entries.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/entries.ts`](../../../../../packages/agent/src/conversations/entries.ts).

## Symbol `AssistantEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L21).

```ts
declare const AssistantEntry: Entry<{
	runId: string;
}>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `CompactionEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L29).

```ts
declare const CompactionEntry: Entry<{
	reason: CompactionReason;
}>;
```

Referenced declarations: [`CompactionReason`](../agents/agent-options.md#symbol-compactionreason), [`Entry`](conversation-records.md#symbol-entry).

## Symbol `ResetEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L27).

```ts
declare const ResetEntry: Entry<never>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `SystemEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L23).

```ts
declare const SystemEntry: Entry<never>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `ToolResultEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L25).

```ts
declare const ToolResultEntry: Entry<{
	diagnostics: ToolDiagnostic[];
}>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry), [`ToolDiagnostic`](../tools/tool-execution.md#symbol-tooldiagnostic).

## Symbol `UserEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L19).

```ts
declare const UserEntry: Entry<never>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `defineEntry`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L8).

```ts
export declare function defineEntry<Value extends JsonValue = never>(kind: string): Entry<Value>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry), [`JsonValue`](../../kit/json.md#symbol-jsonvalue).
